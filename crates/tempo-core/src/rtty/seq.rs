//! RTTY auto-sequencer — a text-pattern QSO state machine over the
//! free-running decoded character stream.
//!
//! RTTY has no slot clock, so unlike the FT8 sequencer this machine is driven
//! by tolerant pattern matchers over a rolling window of decoded characters.
//! Garbled copy is NORMAL on the RTTY bands: callsigns match with one
//! character of fuzz gated by the per-char ATC confidence, and RST fields
//! normalize the classic lost-FIGS garble (`599` printed on the letters plane
//! is `TOO`) plus the `5NN` cut-number convention.
//!
//! The machine is PURE: it consumes [`DecodedChar`]s plus a millisecond clock
//! the caller supplies, and emits [`Action`]s (send this text / log this QSO /
//! abort) that the engine wires to the actual TX path and logbook. Exchange
//! content is table-driven by a mode-neutral [`ExchangeSpec`]
//! ([`crate::contest::casual`] RST/name/QTH and [`crate::contest::field_day`]
//! class/section ship today — a contest serial is a spec entry
//! ([`FieldKind::Serial`]), not an engine change), and every transmitted
//! line is built from operator-editable [`Templates`] with
//! `{CALL}`/`{MYCALL}`/`{RST}`/`{EXCH}`/`{NL}` substitution — the same template layer
//! a manual F-key presses.
//!
//! HUMAN-INITIATE GATE (ARRL FD rule 6.4 bans fully-automated contacts): the
//! machine never starts a session on its own. In [`SeqState::Idle`] decoded
//! text only accumulates — [`RttySeq::start_cq`] and [`RttySeq::answer`] are
//! the only doors in, and both are operator actions. [`find_cq`] exists so the
//! UI can SURFACE a heard CQ for the operator to click; it never transitions
//! the machine.
//!
//! WHERE THE TOLERANCES LIVE: the exchange SHAPE is `tempo_core::contest`'s and
//! is mode-neutral; the garble tolerances are THIS MODULE'S, because they are
//! artefacts of THIS modem. `599` printed on the letters plane is `TOO`, the cut
//! convention sends `5NN`, a lost FIGS prints `3A` as `EA` — none of that is true
//! on CW, phone or FT8, where a station that sends `TOO` sent `TOO`. So each
//! [`FieldKind`] is mapped once, at construction, to a private [`Tolerance`]
//! matcher, and a kind this modem cannot copy tolerantly becomes
//! [`Tolerance::Unsupported`], which claims no token at all rather than guessing.
//!
//! Timeout discipline: while waiting on the peer, every `timeout_ms` of
//! silence sends `AGN` (or repeats the answering call); after `max_repeats`
//! cycles the session aborts — a runner falls back to calling CQ, a
//! search-and-pounce station returns to [`SeqState::Idle`].

use super::demod::DecodedChar;
use crate::contest::{Domain, ExchangeSpec, FieldKind};

// ---- Tunables -------------------------------------------------------------

/// A fuzzed callsign character is only forgiven when the demodulator was NOT
/// confident about it — a confidently-decoded different character means a
/// genuinely different callsign.
const HIGH_CONF: f32 = 0.75;

/// Tokens whose mean per-char confidence sits below this are noise-floor
/// garbage and never participate in a state transition (the blueprint's
/// "confidence gate").
const MIN_TOKEN_CONF: f32 = 0.25;

/// Rolling decoded-text window, in characters (~1 minute at 45.45 baud).
const WINDOW_CAP: usize = 400;

/// Timing knobs. `timeout_ms` runs from the last emitted action (or the last
/// [`RttySeq::on_tx_complete`], when the engine reports it — an RTTY
/// over takes ~10 s of TX time, which the machine cannot see on its own).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SeqConfig {
    pub timeout_ms: u64,
    /// Timeout cycles before the session aborts; cycles `1..max_repeats` send
    /// AGN / repeat the call, cycle `max_repeats` emits [`Action::Abort`].
    pub max_repeats: u32,
}

impl Default for SeqConfig {
    fn default() -> Self {
        Self {
            timeout_ms: 30_000,
            max_repeats: 3,
        }
    }
}

// ---- RTTY copy tolerances -------------------------------------------------

/// How the RTTY parser recognises one exchange slot IN GARBLED COPY.
///
/// This is the half of the old `FieldKind` that must NOT travel with
/// [`ExchangeSpec`]. Garbled copy is normal on the RTTY bands: `599` printed on
/// the letters plane is `TOO`, the cut convention sends `5NN`, and a lost FIGS on
/// a class prints `3A` as `EA`. Those are DECODE ARTEFACTS of this modem. On CW,
/// phone or FT8 they are not — a station that sends `TOO` sent `TOO` — so a spec
/// that carried them would silently rewrite other modes' logs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Tolerance {
    /// Signal report of `digits` digits: `599`, `5NN` (cut), or full letters-plane
    /// garble (`TOO`). Two passes — real digits first, so good copy is never
    /// mis-normalised.
    Rst { digits: u8 },
    /// `min..=max` digits then one letter from `letters` (`3A`), lost-FIGS garble on
    /// the DIGITS forgiven only on the fallback pass.
    DigitsThenLetter {
        min: usize,
        max: usize,
        letters: &'static str,
    },
    /// `min..=max` digits after garble normalisation (a serial, a Check).
    Digits { min: usize, max: usize },
    /// Membership in a domain, with the domain's own trim + uppercase.
    Enum(&'static Domain),
    /// A free word located by its on-air label.
    Word,
    /// A [`FieldKind`] this parser has no tolerant matcher for. It never claims a
    /// token, so a REQUIRED field of this kind never completes a QSO — the safe
    /// failure. [`RttySeq::new`] names it in the app log once, at construction, so
    /// it is visible rather than mysterious.
    Unsupported,
}

/// The RTTY matcher for one mode-neutral field kind.
///
/// ⚠️ `Text { max_len }`'s length limit is deliberately NOT enforced here. The
/// pre-batch-0 `Word` arm accepted any all-alphabetic token of 2+ characters, and
/// this move changes no behaviour. Enforcing `max_len` is a real behaviour change
/// and belongs to the batch that gives the general (non-RTTY) parser its own
/// matchers.
fn tolerance_for(kind: &FieldKind) -> Tolerance {
    match kind {
        FieldKind::Rst { digits } => Tolerance::Rst { digits: *digits },
        FieldKind::Serial { .. } => Tolerance::Digits { min: 1, max: 4 },
        FieldKind::Enum { domain } => Tolerance::Enum(domain),
        FieldKind::Pattern { re } => parse_pattern(re).unwrap_or(Tolerance::Unsupported),
        FieldKind::Text { .. } => Tolerance::Word,
        // No shipped spec uses these, and this modem has no tolerant matcher for
        // any of them. Refusing to match beats guessing.
        FieldKind::Number { .. }
        | FieldKind::Grid { .. }
        | FieldKind::Call
        | FieldKind::OneOf(_) => Tolerance::Unsupported,
    }
}

/// The tiny regex SUBSET this parser understands: `^[0-9]{m,n}[LETTERS]$` and
/// `^[0-9]{n}$` — which is exactly the Class (`3A`) and Check (`74`) shapes, the only
/// two `Pattern` forms the researched contest set needs. Anything else returns `None`
/// and the slot becomes [`Tolerance::Unsupported`] rather than being approximated.
///
/// No regex crate enters the tree for two shapes: a new dependency would go through
/// the `deny` job's licence and lockfile-divergence gates, and a per-token regex in
/// this parser's hot loop would cost more than it bought.
fn parse_pattern(re: &'static str) -> Option<Tolerance> {
    let body = re.strip_prefix('^')?.strip_suffix('$')?;
    let rest = body.strip_prefix("[0-9]")?;
    let (min, max, rest) = match rest.strip_prefix('{') {
        Some(r) => {
            let (n, r) = r.split_once('}')?;
            let (lo, hi) = match n.split_once(',') {
                Some((a, b)) => (a.parse().ok()?, b.parse().ok()?),
                None => {
                    let v: usize = n.parse().ok()?;
                    (v, v)
                }
            };
            if lo == 0 || lo > hi {
                return None;
            }
            (lo, hi, r)
        }
        None => (1usize, 1usize, rest),
    };
    if rest.is_empty() {
        return Some(Tolerance::Digits { min, max });
    }
    let letters = rest.strip_prefix('[')?.strip_suffix(']')?;
    if letters.is_empty() || !letters.chars().all(|c| c.is_ascii_uppercase()) {
        return None;
    }
    Some(Tolerance::DigitsThenLetter { min, max, letters })
}

// ---- Templates ------------------------------------------------------------

/// Operator-editable message templates. Placeholders: `{CALL}` (the peer),
/// `{MYCALL}`, `{RST}` (my sent report), `{EXCH}` (my full exchange string,
/// labels included), `{SERIAL}` (next serial, zero-padded), `{NL}` (a new line:
/// CR LF), plus `{KEY}` for any key in my exchange values.
#[derive(Debug, Clone)]
pub struct Templates {
    pub cq: String,
    pub answer: String,
    pub exchange: String,
    pub agn: String,
    pub sign_off: String,
}

impl Templates {
    pub fn casual() -> Self {
        Self {
            cq: "CQ CQ CQ DE {MYCALL} {MYCALL} {MYCALL} K".into(),
            answer: "{CALL} DE {MYCALL} {MYCALL} K".into(),
            exchange: "{CALL} DE {MYCALL} UR RST {RST} {RST} {EXCH} {CALL} DE {MYCALL} K".into(),
            agn: "{CALL} DE {MYCALL} AGN AGN PSE K".into(),
            sign_off: "{CALL} QSL TU 73 DE {MYCALL} SK".into(),
        }
    }

    pub fn field_day() -> Self {
        Self {
            cq: "CQ FD CQ FD DE {MYCALL} {MYCALL} K".into(),
            answer: "{CALL} DE {MYCALL} {MYCALL} K".into(),
            exchange: "{CALL} DE {MYCALL} {EXCH} {EXCH} K".into(),
            agn: "{CALL} DE {MYCALL} AGN AGN PSE K".into(),
            sign_off: "{CALL} QSL TU 73 DE {MYCALL} K".into(),
        }
    }

    /// The default set for an exchange (falls back to the casual set).
    pub fn for_spec(spec: &ExchangeSpec) -> Self {
        if spec.name == "fieldday" {
            Self::field_day()
        } else {
            Self::casual()
        }
    }
}

// ---- Actions and states ---------------------------------------------------

/// What the machine wants the engine to do. The machine never touches TX or
/// the logbook itself — this crate stays pure.
#[derive(Debug, Clone, PartialEq)]
pub enum Action {
    /// Key this text (already template-rendered).
    SendText(String),
    /// Both exchanges are validated — log the contact. `exchange` is the
    /// peer's fields in schema order, `(key, value)`.
    LogQso {
        call: String,
        exchange: Vec<(String, String)>,
    },
    /// The session gave up (max repeats reached). A runner is already back in
    /// `CallingCq` when this is observed; S&P is back in `Idle`.
    Abort,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SeqState {
    /// Monitoring only. Decoded text accumulates for the UI, but no pattern
    /// ever transitions out of Idle — the operator must start a session.
    Idle,
    /// (Run) my CQ is out; watching for a directed answer or a doubled call.
    CallingCq,
    /// (S&P) I called a station; awaiting their reply with exchange.
    Answering,
    /// My exchange is out; awaiting the peer's exchange (run) or their
    /// TU/QSL confirmation (S&P).
    ExchangeSent,
    /// Contact logged and my closing sent; lingering for the peer's 73.
    Confirmed,
    /// Terminal. The operator (or engine policy) starts the next session.
    Done,
}

// ---- Token layer ----------------------------------------------------------

/// One whitespace-delimited token of the decoded window, uppercased, edge
/// punctuation stripped, per-char confidences kept aligned.
#[derive(Debug, Clone)]
struct Tok {
    text: String,
    conf: Vec<f32>,
}

impl Tok {
    fn mean_conf(&self) -> f32 {
        if self.conf.is_empty() {
            0.0
        } else {
            self.conf.iter().sum::<f32>() / self.conf.len() as f32
        }
    }
}

const EDGE_PUNCT: &[char] = &['?', '.', ',', ':', ';', '!', '"', '\'', '(', ')'];

fn flush_tok(toks: &mut Vec<Tok>, mut t: Tok) {
    while t.text.ends_with(EDGE_PUNCT) {
        t.text.pop();
        t.conf.pop();
    }
    while t.text.starts_with(EDGE_PUNCT) {
        t.text.remove(0);
        t.conf.remove(0);
    }
    if !t.text.is_empty() {
        toks.push(t);
    }
}

/// Tokenize the window. A trailing token NOT followed by whitespace is still
/// mid-decode (`W1A` may become `W1AW` two characters from now) and is
/// deliberately dropped until its terminator arrives — RTTY lines end in
/// CR/LF, so complete traffic always terminates.
fn tokenize(window: &[(char, f32)]) -> Vec<Tok> {
    let mut toks = Vec::new();
    let mut cur = Tok {
        text: String::new(),
        conf: Vec::new(),
    };
    for &(c, f) in window {
        if c.is_whitespace() {
            if !cur.text.is_empty() {
                flush_tok(
                    &mut toks,
                    std::mem::replace(
                        &mut cur,
                        Tok {
                            text: String::new(),
                            conf: Vec::new(),
                        },
                    ),
                );
            }
        } else if c.is_ascii_graphic() {
            cur.text.push(c.to_ascii_uppercase());
            cur.conf.push(f);
        }
        // other control chars (BEL from FIGS-S garble, NUL) are dropped
    }
    toks
}

/// Prosigns/abbreviations that are never callsigns or exchange values.
const KEYWORDS: &[&str] = &[
    "DE", "CQ", "QRZ", "UR", "RST", "TU", "QSL", "PSE", "AGN", "RPT", "K", "KN", "SK", "BK", "R",
    "ES", "HW", "FB", "OM", "GL", "GM", "GA", "GE", "73", "88", "TEST", "FD", "WFD", "NR", "NAME",
    "QTH", "BTU", "EE", "UE", "NW", "NOW",
];

fn is_keyword(t: &str) -> bool {
    KEYWORDS.contains(&t)
}

/// `TU`/`QSL`/`73`/`SK` — plus `UE`, which is `73` printed on the letters
/// plane after a lost FIGS.
const SIGN_OFF: &[&str] = &["TU", "QSL", "73", "SK", "UE"];

const AGN_WORDS: &[&str] = &["AGN", "RPT"];

/// Could this token be a callsign? At least one digit, two letters, 3–10
/// chars of alnum or `/`, not a known prosign, and not an RST (`5NN` is a
/// doubled contest report, never a doubled callsign).
fn plausible_call(t: &str) -> bool {
    let n = t.len();
    (3..=10).contains(&n)
        && t.chars().all(|c| c.is_ascii_alphanumeric() || c == '/')
        && t.chars().any(|c| c.is_ascii_digit())
        && t.chars().filter(|c| c.is_ascii_alphabetic()).count() >= 2
        && !is_keyword(t)
        && normalize_rst(t, 3).is_none()
}

/// Index in `long` whose removal yields `short` (`long.len() == short.len()+1`).
fn one_deleted(long: &[char], short: &[char]) -> Option<usize> {
    let mut i = 0;
    while i < short.len() && long[i] == short[i] {
        i += 1;
    }
    if long[i + 1..] == short[i..] {
        Some(i)
    } else {
        None
    }
}

/// Case-insensitive callsign match with one character of fuzz, gated by the
/// demodulator's per-char confidence:
/// * exact match — always;
/// * one substituted char — only if that char decoded with LOW confidence
///   (a high-confidence different character is a different station);
/// * one dropped char — allowed (nothing decoded, nothing to gate on);
/// * one inserted char — only if the inserted char is low-confidence.
///
/// Fuzz needs 4+ characters of expected call to bite on.
fn call_matches(expected: &str, tok: &Tok) -> bool {
    let e: Vec<char> = expected.trim().to_ascii_uppercase().chars().collect();
    let g: Vec<char> = tok.text.chars().collect();
    if e == g {
        return true;
    }
    if e.len() < 4 {
        return false;
    }
    if e.len() == g.len() {
        let diffs: Vec<usize> = (0..e.len()).filter(|&i| e[i] != g[i]).collect();
        return diffs.len() == 1 && tok.conf.get(diffs[0]).is_none_or(|&c| c < HIGH_CONF);
    }
    if g.len() + 1 == e.len() {
        return one_deleted(&e, &g).is_some();
    }
    if g.len() == e.len() + 1 {
        if let Some(pos) = one_deleted(&g, &e) {
            return tok.conf.get(pos).is_none_or(|&c| c < HIGH_CONF);
        }
    }
    false
}

// ---- Garble normalization -------------------------------------------------

/// The digit a letter garbles FROM when a FIGS shift is lost — the ITA2
/// shared-code pairs (the QWERTYUIOP row maps to 1234567890).
fn garble_digit(c: char) -> Option<char> {
    match c {
        'Q' => Some('1'),
        'W' => Some('2'),
        'E' => Some('3'),
        'R' => Some('4'),
        'T' => Some('5'),
        'Y' => Some('6'),
        'U' => Some('7'),
        'I' => Some('8'),
        'O' => Some('9'),
        'P' => Some('0'),
        _ => None,
    }
}

/// Normalize a token to an RST if possible: digits pass through, `N` is the 9
/// cut number (`5NN`), and the QWERTYUIOP letters map back through the lost-
/// FIGS garble (`TOO` → `599`). Valid RST = `digits` digits, readability 1–5,
/// every other position 1–9. The shipped RST slot passes `digits: 3`, so at
/// that argument this is character for character the pre-batch-0 test.
fn normalize_rst(t: &str, digits: u8) -> Option<String> {
    if t.len() != digits as usize {
        return None;
    }
    let mut out = String::new();
    for c in t.chars() {
        let d = if c.is_ascii_digit() {
            c
        } else if c == 'N' {
            '9'
        } else {
            garble_digit(c)?
        };
        out.push(d);
    }
    let b = out.as_bytes();
    // Readability tops out at 5; no other position may be 0. At `digits == 3`
    // this is exactly the pre-batch-0 `b[1] != b'0' && b[2] != b'0'`.
    //
    // The `is_empty` guard is not dead code. Before batch 0 the length was fixed at 3 and `b[0]`
    // could not fault; generalising to a `digits` parameter moved that guarantee into the caller,
    // and the promoted `contest::FieldKind::Rst { digits }` carries no non-zero invariant — so a
    // future ruleset declaring `digits: 0` would index an empty slice here. Refusing an empty
    // token is the right answer anyway: a report with no digits is not a report.
    if b.is_empty() {
        return None;
    }
    if (b'1'..=b'5').contains(&b[0]) && b[1..].iter().all(|&x| x != b'0') {
        Some(out)
    } else {
        None
    }
}

/// Normalize a token to a Field Day class: `min..=max` digits (garble tolerated)
/// followed by one legal class letter. `garble` enables the lost-FIGS
/// letter→digit map on the digit part (`EA` → `3A`) — the caller tries literal
/// digits first. The shipped class slot passes `1..=2`, so at those bounds the
/// length test is exactly the pre-batch-0 `(2..=3).contains(&ch.len())`.
fn normalize_class(t: &str, min: usize, max: usize, letters: &str, garble: bool) -> Option<String> {
    let ch: Vec<char> = t.chars().collect();
    if !(min + 1..=max + 1).contains(&ch.len()) {
        return None;
    }
    let last = ch[ch.len() - 1];
    if !letters.contains(last) {
        return None;
    }
    let mut digits = String::new();
    for &c in &ch[..ch.len() - 1] {
        let d = if c.is_ascii_digit() {
            c
        } else if garble {
            garble_digit(c)?
        } else {
            return None;
        };
        digits.push(d);
    }
    Some(format!("{digits}{last}"))
}

/// Normalize a token to `min..=max` digits after garble mapping (a contest
/// serial, a Sweepstakes check). Was `normalize_serial`, hardcoded to 1–4; the
/// shipped Serial slot passes exactly those bounds, so nothing moved.
fn normalize_digits(t: &str, min: usize, max: usize) -> Option<String> {
    if !(min..=max).contains(&t.len()) {
        return None;
    }
    t.chars()
        .map(|c| {
            if c.is_ascii_digit() {
                Some(c)
            } else {
                garble_digit(c)
            }
        })
        .collect()
}

// ---- CQ detection (UI surface) --------------------------------------------

/// Find the newest `CQ ... DE <CALL>` in a stretch of decoded text — for the
/// UI to surface a clickable CQ. This NEVER drives the machine (the operator
/// clicking the surfaced call and the UI calling [`RttySeq::answer`] is the
/// human gate).
pub fn find_cq(text: &str) -> Option<String> {
    let mut window: Vec<(char, f32)> = text.chars().map(|c| (c, 1.0)).collect();
    window.push((' ', 1.0)); // explicit text is complete — terminate the tail
    let toks = tokenize(&window);
    let mut found = None;
    for i in 0..toks.len() {
        if toks[i].text != "CQ" {
            continue;
        }
        // "CQ CQ CQ DE W1AW", "CQ FD DE W1AW", "CQ TEST DE W1AW"
        for j in i + 1..(i + 4).min(toks.len()) {
            if toks[j].text == "DE" {
                if let Some(t) = toks.get(j + 1) {
                    if plausible_call(&t.text) {
                        found = Some(t.text.clone());
                    }
                }
                break;
            }
        }
    }
    found
}

// ---- The machine ----------------------------------------------------------

/// The RTTY QSO auto-sequencer. Feed it decoded characters and a clock; drain
/// [`Action`]s. See the module docs for the state flow.
#[derive(Debug)]
pub struct RttySeq {
    mycall: String,
    spec: &'static ExchangeSpec,
    /// One matcher per `spec.fields` entry, in the same order — built once at
    /// construction so the parse loop is a zip, not a per-token dispatch.
    tolerances: Vec<Tolerance>,
    pub templates: Templates,
    pub cfg: SeqConfig,
    /// My own exchange values, `(key, value)` — e.g. `[("RST","599"),
    /// ("NAME","ALEX"),("QTH","MADISON")]` or `[("CLASS","2A"),
    /// ("SECTION","WI")]`. Feeds `{EXCH}`/`{RST}`/`{KEY}` substitution.
    my_exchange: Vec<(String, String)>,
    state: SeqState,
    /// true = this session started with my CQ (run); false = S&P.
    running: bool,
    peer: Option<String>,
    peer_fields: Vec<(String, String)>,
    window: Vec<(char, f32)>,
    actions: Vec<Action>,
    last_sent: String,
    wait_since: u64,
    repeats: u32,
    /// The next serial to ISSUE — state, not history. The value a contact was
    /// actually given lives in [`issued`](Self::issued) until the contact ends.
    next_serial: u32,
    /// ⭐ **The serial ISSUED to the peer in flight, and the whole of the fix.**
    ///
    /// A serial is issued when an exchange is composed **for a peer that does not
    /// already have one**. A repeat, an AGN, a re-call and a CQ all render from
    /// this and advance nothing.
    ///
    /// Until 2026-09-08 `{SERIAL}` rendered the live counter and `log_and_close`
    /// advanced it, which is the OPPOSITE rule: the counter moved at LOG time, so a
    /// serial went out of date only after the contact, and the sign-off — rendered
    /// after the increment — already carried the NEXT contact's number. The naive
    /// repair (advance on every render) is worse: three of this machine's render
    /// sites repeat the same exchange to the same station, so sending your exchange
    /// twice would send two different numbers and the second is the one the other
    /// operator copies — the cross-check error the not-reused ruling exists to
    /// prevent, inverted.
    ///
    /// A serial sent into a FAILED contact is not reused: an abort drops this and
    /// the counter has already moved past it. A gap is invisible to every log
    /// checker; the same serial sent to two stations is an error against both.
    issued: Option<(String, u32)>,
}

impl RttySeq {
    pub fn new(mycall: &str, spec: &'static ExchangeSpec, my_exchange: &[(&str, &str)]) -> Self {
        let tolerances: Vec<Tolerance> =
            spec.fields.iter().map(|f| tolerance_for(&f.kind)).collect();
        for (f, t) in spec.fields.iter().zip(&tolerances) {
            if *t == Tolerance::Unsupported {
                // Loud once, at construction, rather than a silent never-matches
                // at 0200 on contest night.
                crate::applog::info(
                    "rtty",
                    &format!(
                        "exchange {:?}: slot {:?} has no RTTY matcher — it will never be copied",
                        spec.name, f.key
                    ),
                );
            }
        }
        Self {
            mycall: mycall.trim().to_ascii_uppercase(),
            templates: Templates::for_spec(spec),
            spec,
            tolerances,
            cfg: SeqConfig::default(),
            my_exchange: my_exchange
                .iter()
                .map(|(k, v)| (k.to_string(), v.trim().to_ascii_uppercase()))
                .collect(),
            state: SeqState::Idle,
            running: false,
            peer: None,
            peer_fields: Vec::new(),
            window: Vec::new(),
            actions: Vec::new(),
            last_sent: String::new(),
            wait_since: 0,
            repeats: 0,
            next_serial: 1,
            issued: None,
        }
    }

    /// The call this machine sends (`{MYCALL}`), as it was armed with.
    pub fn mycall(&self) -> &str {
        &self.mycall
    }

    pub fn state(&self) -> SeqState {
        self.state
    }

    pub fn peer(&self) -> Option<&str> {
        self.peer.as_deref()
    }

    pub fn peer_exchange(&self) -> &[(String, String)] {
        &self.peer_fields
    }

    /// My own exchange values as this machine sends them: what a contact it logs was sent.
    pub fn my_exchange(&self) -> &[(String, String)] {
        &self.my_exchange
    }

    /// A new value for a slot I already send. ⚠️ The caller's to ask only with no contact under
    /// way: one that is keeps the exchange its peer copied, its repeats too.
    pub fn set_my_field(&mut self, key: &str, value: &str) {
        if let Some((_, v)) = self.my_exchange.iter_mut().find(|(k, _)| k == key) {
            *v = value.trim().to_ascii_uppercase();
        }
    }

    /// The exchange this session was ARMED with — the one [`peer_exchange`] was
    /// copied against, so its slot ids are the only ones that can appear there.
    ///
    /// A consumer that needs to turn those slot ids back into anything (an ADIF
    /// column, a label) must read the spec from HERE rather than re-derive it from
    /// whatever the settings say now: a session outlives the switch that chose it,
    /// and a re-derivation names the wrong exchange for the contact in flight.
    ///
    /// [`peer_exchange`]: Self::peer_exchange
    pub fn spec(&self) -> &'static ExchangeSpec {
        self.spec
    }

    /// The rolling decoded window as text (for the UI RX pane / [`find_cq`]).
    pub fn window_text(&self) -> String {
        self.window.iter().map(|&(c, _)| c).collect()
    }

    /// Drain the pending actions.
    pub fn take_actions(&mut self) -> Vec<Action> {
        std::mem::take(&mut self.actions)
    }

    // -- Operator entry points (the human-initiate gate) --

    /// Operator starts running: send CQ and watch for answers.
    pub fn start_cq(&mut self, now_ms: u64) {
        self.running = true;
        self.peer = None;
        self.peer_fields.clear();
        self.window.clear();
        self.repeats = 0;
        // A CQ has no peer, so it renders the next number to be issued and issues
        // nothing. Reached from an abort too: that contact's number is already spent
        // and is deliberately skipped rather than handed to the next station.
        self.issued = None;
        let tpl = self.templates.cq.clone();
        let text = self.render(&tpl);
        self.send(text, now_ms);
        self.state = SeqState::CallingCq;
    }

    /// Operator answers a heard CQ (search & pounce).
    pub fn answer(&mut self, call: &str, now_ms: u64) {
        self.running = false;
        self.peer = Some(call.trim().to_ascii_uppercase());
        self.peer_fields.clear();
        self.window.clear();
        self.repeats = 0;
        // Composing FOR a peer — this is one of the two places a serial is issued.
        self.issue_serial();
        let tpl = self.templates.answer.clone();
        let text = self.render(&tpl);
        self.send(text, now_ms);
        self.state = SeqState::Answering;
    }

    /// Operator kills the session. Silent — no [`Action::Abort`] (they know).
    pub fn abort(&mut self) {
        self.state = SeqState::Idle;
        self.peer = None;
        self.peer_fields.clear();
        self.window.clear();
        self.repeats = 0;
        self.issued = None;
    }

    // -- Engine hooks --

    /// Decoded characters arrived.
    pub fn feed(&mut self, chars: &[DecodedChar], now_ms: u64) {
        for d in chars {
            self.window.push((d.ch, d.confidence));
        }
        if self.window.len() > WINDOW_CAP {
            let excess = self.window.len() - WINDOW_CAP;
            self.window.drain(..excess);
        }
        self.advance(now_ms);
    }

    /// Convenience for text without per-char confidence (treated as certain).
    pub fn feed_text(&mut self, text: &str, now_ms: u64) {
        let chars: Vec<DecodedChar> = text
            .chars()
            .map(|c| DecodedChar {
                ch: c,
                confidence: 1.0,
            })
            .collect();
        self.feed(&chars, now_ms);
    }

    /// The engine finished keying the last `SendText` — restart the reply
    /// timer from now (an RTTY over takes many seconds of TX the machine
    /// cannot see). In `Confirmed`, the closing went out: the QSO is done.
    pub fn on_tx_complete(&mut self, now_ms: u64) {
        self.wait_since = now_ms;
        if self.state == SeqState::Confirmed {
            self.state = SeqState::Done;
        }
    }

    /// Clock tick: timeout → AGN/repeat, then abort after `max_repeats`.
    pub fn tick(&mut self, now_ms: u64) {
        if matches!(self.state, SeqState::Idle | SeqState::Done) {
            return;
        }
        if now_ms.saturating_sub(self.wait_since) < self.cfg.timeout_ms {
            return;
        }
        match self.state {
            SeqState::CallingCq => {
                // Nobody answered — CQ again. Never aborts on its own; the operator
                // owns stopping a run, and Stop TX is that act (the engine's halt
                // aborts the run, as it ends JS8's schedule).
                let tpl = self.templates.cq.clone();
                let text = self.render(&tpl);
                self.send(text, now_ms);
            }
            SeqState::Confirmed => self.state = SeqState::Done,
            SeqState::Answering | SeqState::ExchangeSent => {
                self.repeats += 1;
                if self.repeats >= self.cfg.max_repeats {
                    self.actions.push(Action::Abort);
                    if self.running {
                        self.start_cq(now_ms);
                    } else {
                        self.abort();
                    }
                } else if self.state == SeqState::Answering && !self.heard_mycall() {
                    // They never came back to us — call again.
                    let tpl = self.templates.answer.clone();
                    let text = self.render(&tpl);
                    self.send(text, now_ms);
                } else {
                    // In-QSO no-copy — ask for a repeat.
                    let tpl = self.templates.agn.clone();
                    let text = self.render(&tpl);
                    self.send(text, now_ms);
                }
            }
            SeqState::Idle | SeqState::Done => unreachable!(),
        }
    }

    // -- Internals --

    fn send(&mut self, text: String, now_ms: u64) {
        self.last_sent = text.clone();
        self.actions.push(Action::SendText(text));
        self.wait_since = now_ms;
    }

    fn heard_mycall(&self) -> bool {
        tokenize(&self.window)
            .iter()
            .any(|t| call_matches(&self.mycall, t))
    }

    fn my_field(&self, key: &str) -> Option<&str> {
        self.my_exchange
            .iter()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.as_str())
    }

    /// My exchange as sent on the air: labeled fields as `LABEL VALUE`, bare
    /// fields as `VALUE`, RST excluded (it has its own `{RST}` slot).
    fn my_exch_string(&self) -> String {
        let mut parts = Vec::new();
        for f in self.spec.fields {
            if matches!(f.kind, FieldKind::Rst { .. }) {
                continue;
            }
            if let Some(v) = self.my_field(f.key) {
                match f.label {
                    Some(l) => parts.push(format!("{l} {v}")),
                    None => parts.push(v.to_string()),
                }
            }
        }
        parts.join(" ")
    }

    /// The serial to RENDER right now: the one issued to the peer in flight, or —
    /// with nothing in flight, which is what a CQ is — the next one to be issued,
    /// without issuing it.
    fn serial_now(&self) -> u32 {
        self.issued.as_ref().map_or(self.next_serial, |(_, n)| *n)
    }

    /// Issue a serial to [`peer`](Self::peer), unless they already have one.
    ///
    /// Called exactly where an exchange is COMPOSED FOR a peer — `answer` and the
    /// detect-answer step of a run. The repeat paths do not call it, which is why a
    /// repeat sends the number the other operator has already copied.
    fn issue_serial(&mut self) {
        let Some(peer) = self.peer.clone() else {
            return;
        };
        if self.issued.as_ref().is_some_and(|(p, _)| *p == peer) {
            return;
        }
        self.issued = Some((peer, self.next_serial));
        self.next_serial += 1;
    }

    fn render(&self, tpl: &str) -> String {
        let mut s = tpl.to_string();
        s = s.replace("{MYCALL}", &self.mycall);
        s = s.replace("{CALL}", self.peer.as_deref().unwrap_or("?"));
        s = s.replace("{RST}", self.my_field("RST").unwrap_or("599"));
        s = s.replace("{EXCH}", &self.my_exch_string());
        s = s.replace("{SERIAL}", &format!("{:03}", self.serial_now()));
        // A new line on the air: CR then LF, the RTTY order — what the F-key expander fills it
        // with too (`ui/src/features/rttyMacros.ts`). Before the exchange keys, so none can
        // shadow it.
        s = s.replace("{NL}", "\r\n");
        for (k, v) in &self.my_exchange {
            s = s.replace(&format!("{{{k}}}"), v);
        }
        s
    }

    fn advance(&mut self, now_ms: u64) {
        let toks = tokenize(&self.window);
        match self.state {
            // Never self-start (ARRL 6.4): Idle only accumulates text.
            SeqState::Idle | SeqState::Done => {}
            SeqState::CallingCq => {
                if let Some(call) = self.detect_answer(&toks) {
                    self.peer = Some(call);
                    self.window.clear();
                    self.repeats = 0;
                    // The other place a serial is issued: a run composing its
                    // exchange for the station that came back.
                    self.issue_serial();
                    let tpl = self.templates.exchange.clone();
                    let text = self.render(&tpl);
                    self.send(text, now_ms);
                    self.state = SeqState::ExchangeSent;
                }
            }
            SeqState::Answering => {
                // Only lines addressed to us count — the runner may be
                // working someone else.
                if !toks.iter().any(|t| call_matches(&self.mycall, t)) {
                    return;
                }
                if let Some(fields) = self.parse_exchange(&toks) {
                    self.peer_fields = fields;
                    self.window.clear();
                    self.repeats = 0;
                    let tpl = self.templates.exchange.clone();
                    let text = self.render(&tpl);
                    self.send(text, now_ms);
                    self.state = SeqState::ExchangeSent;
                }
            }
            SeqState::ExchangeSent => {
                if self.heard_word(&toks, AGN_WORDS) {
                    // Peer wants a repeat — resend, don't count it against
                    // the abort budget (they are alive).
                    let text = self.last_sent.clone();
                    self.window.clear();
                    self.send(text, now_ms);
                    return;
                }
                if self.running {
                    // Awaiting the caller's exchange.
                    if let Some(fields) = self.parse_exchange(&toks) {
                        self.peer_fields = fields;
                        self.log_and_close(now_ms);
                    }
                } else {
                    // Awaiting the runner's confirmation.
                    if self.heard_word(&toks, SIGN_OFF) {
                        self.log_and_close(now_ms);
                    }
                }
            }
            SeqState::Confirmed => {
                if self.heard_word(&toks, SIGN_OFF) {
                    self.state = SeqState::Done;
                }
            }
        }
    }

    fn heard_word(&self, toks: &[Tok], set: &[&str]) -> bool {
        toks.iter()
            .any(|t| set.contains(&t.text.as_str()) && t.mean_conf() >= MIN_TOKEN_CONF)
    }

    /// Both exchanges validated: log, close, linger for the peer's 73.
    fn log_and_close(&mut self, now_ms: u64) {
        let call = self.peer.clone().unwrap_or_default();
        self.actions.push(Action::LogQso {
            call,
            exchange: self.peer_fields.clone(),
        });
        self.window.clear();
        self.repeats = 0;
        // The sign-off describes THIS contact, so it renders BEFORE the issued value
        // is dropped. The counter is not touched here at all: it moved when the
        // exchange was composed, which is what "issued, not logged" means.
        let tpl = self.templates.sign_off.clone();
        let text = self.render(&tpl);
        self.send(text, now_ms);
        self.issued = None;
        self.state = SeqState::Confirmed;
    }

    fn acceptable_call(&self, t: &Tok) -> bool {
        plausible_call(&t.text) && t.mean_conf() >= MIN_TOKEN_CONF
    }

    /// Who answered my CQ? Two forms, newest match wins:
    /// (a) directed — `<MYCALL> DE <CALL>` (my call fuzzy-matched);
    /// (b) pileup style — a doubled bare call (`W1XYZ W1XYZ`), as long as it
    ///     is not part of someone ELSE's CQ or directed answer.
    fn detect_answer(&self, toks: &[Tok]) -> Option<String> {
        let mut found = None;
        for i in 0..toks.len() {
            if call_matches(&self.mycall, &toks[i])
                && i + 2 < toks.len()
                && toks[i + 1].text == "DE"
                && self.acceptable_call(&toks[i + 2])
            {
                found = Some(toks[i + 2].text.clone());
                continue;
            }
            if i + 1 < toks.len()
                && self.acceptable_call(&toks[i])
                && toks[i + 1].text == toks[i].text
                && !call_matches(&self.mycall, &toks[i])
            {
                let near_cq = toks[i.saturating_sub(3)..i].iter().any(|t| t.text == "CQ");
                let answering_other =
                    i >= 2 && toks[i - 1].text == "DE" && !call_matches(&self.mycall, &toks[i - 2]);
                if !near_cq && !answering_other {
                    found = Some(toks[i].text.clone());
                }
            }
        }
        found
    }

    /// A token may carry an exchange value if it is unclaimed, confident
    /// enough, and not a prosign or either station's callsign.
    fn usable(&self, toks: &[Tok], claimed: &[bool], i: usize) -> bool {
        !claimed[i]
            && !is_keyword(&toks[i].text)
            && toks[i].mean_conf() >= MIN_TOKEN_CONF
            && !call_matches(&self.mycall, &toks[i])
            && self.peer.as_deref() != Some(toks[i].text.as_str())
    }

    /// Tolerant table-driven exchange parse: each spec field claims the
    /// first token that matches its TOLERANCE (labeled word fields claim the
    /// first acceptable word AFTER their label). Repeats of a claimed value
    /// (`599 599`) are claimed with it so a later digits field cannot steal
    /// one. `None` until every REQUIRED field has been copied — fields
    /// accumulate across transmissions because the window survives an AGN
    /// cycle.
    ///
    /// The match is on [`Tolerance`], never on [`FieldKind`] directly: the kind
    /// says what the slot IS and the tolerance says how THIS modem copies it.
    fn parse_exchange(&self, toks: &[Tok]) -> Option<Vec<(String, String)>> {
        let mut claimed = vec![false; toks.len()];
        let mut out = Vec::new();
        for (f, tol) in self.spec.fields.iter().zip(&self.tolerances) {
            let mut hit: Option<(usize, String)> = None;
            match *tol {
                Tolerance::Rst { digits } => {
                    // Pass A: tokens that still contain a digit (599, 5NN).
                    // Pass B: full letters-plane garble (TOO).
                    for garbled in [false, true] {
                        if hit.is_some() {
                            break;
                        }
                        for i in 0..toks.len() {
                            if !self.usable(toks, &claimed, i) {
                                continue;
                            }
                            let has_digit = toks[i].text.chars().any(|c| c.is_ascii_digit());
                            if has_digit == garbled {
                                continue;
                            }
                            if let Some(v) = normalize_rst(&toks[i].text, digits) {
                                hit = Some((i, v));
                                break;
                            }
                        }
                    }
                }
                Tolerance::DigitsThenLetter { min, max, letters } => {
                    // Literal digits first; garble mapping only as a fallback
                    // so real copy is never mis-normalized.
                    for garbled in [false, true] {
                        if hit.is_some() {
                            break;
                        }
                        for i in 0..toks.len() {
                            if !self.usable(toks, &claimed, i) {
                                continue;
                            }
                            if let Some(v) =
                                normalize_class(&toks[i].text, min, max, letters, garbled)
                            {
                                hit = Some((i, v));
                                break;
                            }
                        }
                    }
                }
                Tolerance::Enum(domain) => {
                    for i in 0..toks.len() {
                        if !self.usable(toks, &claimed, i) {
                            continue;
                        }
                        let t = toks[i].text.as_str();
                        // Was `valid_section(t) || t == "MX" || t == "DX"`. The
                        // domain IS that set, derived from the same validated
                        // sections table, and its normalisation is character for
                        // character `valid_section`'s.
                        if domain.contains(t) {
                            hit = Some((i, t.to_string()));
                            break;
                        }
                    }
                }
                Tolerance::Digits { min, max } => {
                    for i in 0..toks.len() {
                        if !self.usable(toks, &claimed, i) {
                            continue;
                        }
                        if let Some(v) = normalize_digits(&toks[i].text, min, max) {
                            hit = Some((i, v));
                            break;
                        }
                    }
                }
                Tolerance::Word => {
                    let label = f.label.unwrap_or(f.key);
                    if let Some(li) = toks.iter().position(|t| t.text == label) {
                        for i in li + 1..toks.len() {
                            if !self.usable(toks, &claimed, i) {
                                continue;
                            }
                            let t = &toks[i].text;
                            if t.len() >= 2 && t.chars().all(|c| c.is_ascii_alphabetic()) {
                                hit = Some((i, t.clone()));
                                break;
                            }
                        }
                    }
                }
                // No matcher, so no claim: `hit` stays `None` and a REQUIRED slot
                // of this kind refuses the QSO rather than logging a guess.
                Tolerance::Unsupported => {}
            }
            match hit {
                Some((idx, v)) => {
                    let text = toks[idx].text.clone();
                    for (i, t) in toks.iter().enumerate() {
                        if t.text == text {
                            claimed[i] = true;
                        }
                    }
                    out.push((f.key.to_string(), v));
                }
                None => {
                    if f.required {
                        return None;
                    }
                }
            }
        }
        Some(out)
    }
}

// ---- Tests ----------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    const MYCALL: &str = "KD9TAW";

    fn casual_seq() -> RttySeq {
        RttySeq::new(
            MYCALL,
            crate::contest::casual(),
            &[("RST", "599"), ("NAME", "ALEX"), ("QTH", "MADISON")],
        )
    }

    fn fd_seq() -> RttySeq {
        RttySeq::new(
            MYCALL,
            // ARRL FD: `2A` is an A-F class. The Winter FD leg has its own
            // fixtures below, because the two letter sets are disjoint.
            crate::contest::field_day(crate::fieldday::FdEvent::ArrlFd),
            &[("CLASS", "2A"), ("SECTION", "WI")],
        )
    }

    /// The other event the engine can arm the sequencer with. A separate fixture
    /// because `field_day` returns a separate spec per event (disjoint class letters),
    /// so a claim about "the shipped exchanges" is only checked by visiting both.
    fn wfd_seq() -> RttySeq {
        RttySeq::new(
            MYCALL,
            crate::contest::field_day(crate::fieldday::FdEvent::WinterFd),
            &[("CLASS", "2M"), ("SECTION", "EPA")],
        )
    }

    fn sends(actions: &[Action]) -> Vec<String> {
        actions
            .iter()
            .filter_map(|a| match a {
                Action::SendText(t) => Some(t.clone()),
                _ => None,
            })
            .collect()
    }

    fn logs(actions: &[Action]) -> Vec<(String, Vec<(String, String)>)> {
        actions
            .iter()
            .filter_map(|a| match a {
                Action::LogQso { call, exchange } => Some((call.clone(), exchange.clone())),
                _ => None,
            })
            .collect()
    }

    fn field<'a>(exch: &'a [(String, String)], key: &str) -> Option<&'a str> {
        exch.iter().find(|(k, _)| k == key).map(|(_, v)| v.as_str())
    }

    /// DecodedChars at a uniform confidence.
    fn chars(text: &str, conf: f32) -> Vec<DecodedChar> {
        text.chars()
            .map(|ch| DecodedChar {
                ch,
                confidence: conf,
            })
            .collect()
    }

    // -- Human-initiate gate --

    /// `{NL}` is a line break on the air — CR then LF, the RTTY order — wherever the
    /// template puts it, exactly as the F-key expander (`ui/src/features/rttyMacros.ts`)
    /// fills it. A contest logger picks a call out of a line more easily than out of a run.
    #[test]
    fn nl_token_renders_cr_lf_wherever_it_sits() {
        let mut s = casual_seq();
        s.templates.cq = "{NL}CQ DE {MYCALL}{NL}K{NL}".into();
        s.start_cq(0);
        assert_eq!(
            sends(&s.take_actions()),
            vec![format!("\r\nCQ DE {MYCALL}\r\nK\r\n")]
        );
    }

    #[test]
    fn never_self_starts() {
        let mut seq = casual_seq();
        seq.feed_text("CQ CQ CQ DE W1AW W1AW K\n", 0);
        seq.feed_text("KD9TAW DE W1AW UR RST 599 599 NAME BOB K\n", 1_000);
        seq.feed_text("W1AW W1AW\n", 2_000);
        assert_eq!(seq.state(), SeqState::Idle);
        assert!(seq.take_actions().is_empty(), "Idle must emit nothing");
        // ...but the UI can still surface the CQ for the operator to click.
        assert_eq!(find_cq(&seq.window_text()).as_deref(), Some("W1AW"));
    }

    #[test]
    fn tick_in_idle_is_silent() {
        let mut seq = casual_seq();
        seq.feed_text("CQ DE W1AW W1AW K\n", 0);
        seq.tick(120_000);
        assert_eq!(seq.state(), SeqState::Idle);
        assert!(seq.take_actions().is_empty());
    }

    // -- Happy paths, both schemas, both roles --

    #[test]
    fn runner_casual_full_qso() {
        let mut seq = casual_seq();
        seq.start_cq(0);
        let a = seq.take_actions();
        assert_eq!(seq.state(), SeqState::CallingCq);
        let s = sends(&a);
        assert_eq!(s.len(), 1);
        assert!(s[0].contains("CQ") && s[0].contains(MYCALL), "cq: {}", s[0]);

        // W1AW answers, directed.
        seq.feed_text("KD9TAW DE W1AW W1AW K\n", 10_000);
        assert_eq!(seq.state(), SeqState::ExchangeSent);
        assert_eq!(seq.peer(), Some("W1AW"));
        let s = sends(&seq.take_actions());
        assert_eq!(s.len(), 1);
        assert!(
            s[0].contains("W1AW") && s[0].contains("599") && s[0].contains("NAME ALEX"),
            "exchange: {}",
            s[0]
        );

        // His exchange comes back.
        seq.feed_text(
            "KD9TAW DE W1AW R UR RST 599 599 NAME BOB QTH BOSTON K\n",
            30_000,
        );
        assert_eq!(seq.state(), SeqState::Confirmed);
        let a = seq.take_actions();
        let l = logs(&a);
        assert_eq!(l.len(), 1);
        assert_eq!(l[0].0, "W1AW");
        assert_eq!(field(&l[0].1, "RST"), Some("599"));
        assert_eq!(field(&l[0].1, "NAME"), Some("BOB"));
        assert_eq!(field(&l[0].1, "QTH"), Some("BOSTON"));
        let s = sends(&a);
        assert!(
            s[0].contains("TU") && s[0].contains("73"),
            "close: {}",
            s[0]
        );

        // His 73 ends it.
        seq.feed_text("73 SK\n", 45_000);
        assert_eq!(seq.state(), SeqState::Done);
    }

    #[test]
    fn runner_fieldday_full_qso() {
        let mut seq = fd_seq();
        seq.start_cq(0);
        let s = sends(&seq.take_actions());
        assert!(s[0].contains("CQ FD"), "fd cq: {}", s[0]);

        // Pileup-style doubled bare call (no DE).
        seq.feed_text("W1XYZ W1XYZ K\n", 10_000);
        assert_eq!(seq.state(), SeqState::ExchangeSent);
        assert_eq!(seq.peer(), Some("W1XYZ"));
        let s = sends(&seq.take_actions());
        assert!(s[0].contains("2A WI 2A WI"), "fd exchange: {}", s[0]);

        seq.feed_text("KD9TAW DE W1XYZ R 4A WI 4A WI K\n", 30_000);
        assert_eq!(seq.state(), SeqState::Confirmed);
        let a = seq.take_actions();
        let l = logs(&a);
        assert_eq!(l.len(), 1);
        assert_eq!(l[0].0, "W1XYZ");
        assert_eq!(field(&l[0].1, "CLASS"), Some("4A"));
        assert_eq!(field(&l[0].1, "SECTION"), Some("WI"));

        seq.feed_text("TU 73\n", 45_000);
        assert_eq!(seq.state(), SeqState::Done);
    }

    /// FAILING-FIRST REPRO for the Winter Field Day class letters.
    ///
    /// Winter Field Day's classes are H/I/O/M (Home / Indoor / Outdoor /
    /// Mobile) — winterfieldday.org/downloads/2026-rules-v3.pdf, "V3 9.8.25",
    /// read in full 2026-09-07: *"Class Options: H - Home station… I - Indoor
    /// station… O - Outdoor station… M - Mobile / Mobile Stationary"*, with the
    /// worked example *"If you have two stations and you are mobile in East
    /// Pennsylvania, you are 2M EPA."*
    ///
    /// The shipped parser matched `^[0-9]{1,2}[ABCDEF]$` for BOTH events, so a
    /// legal WFD class never satisfied the required CLASS slot and the QSO
    /// never auto-logged. Not a cosmetic mismatch: NONE of H/I/O/M is in
    /// ABCDEF, so the RTTY auto-sequencer could not complete a single Winter
    /// Field Day contact.
    #[test]
    fn a_winter_field_day_class_completes_the_exchange() {
        let mut seq = RttySeq::new(
            MYCALL,
            crate::contest::field_day(crate::fieldday::FdEvent::WinterFd),
            &[("CLASS", "2M"), ("SECTION", "EPA")],
        );
        seq.start_cq(0);
        seq.feed_text("W1XYZ W1XYZ K\n", 10_000);
        assert_eq!(seq.state(), SeqState::ExchangeSent);
        seq.take_actions();

        // The sponsor's own example exchange, sent back at me.
        seq.feed_text("KD9TAW DE W1XYZ R 2M EPA 2M EPA K\n", 30_000);
        assert_eq!(
            seq.state(),
            SeqState::Confirmed,
            "a legal WFD class must complete the exchange"
        );
        let l = logs(&seq.take_actions());
        assert_eq!(l.len(), 1, "the QSO must auto-log");
        assert_eq!(field(&l[0].1, "CLASS"), Some("2M"));
        assert_eq!(field(&l[0].1, "SECTION"), Some("EPA"));
    }

    /// The other half of the same rule, and the reason the fix is per-event
    /// rather than a widened letter set: ARRL Field Day's classes are A–F, so
    /// an ARRL FD sequencer must still REFUSE a WFD class. A build that
    /// accepted both would log `2M` as a legal ARRL FD entry.
    #[test]
    fn arrl_field_day_still_refuses_a_winter_field_day_class() {
        let mut seq = RttySeq::new(
            MYCALL,
            crate::contest::field_day(crate::fieldday::FdEvent::ArrlFd),
            &[("CLASS", "2A"), ("SECTION", "WI")],
        );
        seq.start_cq(0);
        seq.feed_text("W1XYZ W1XYZ K\n", 10_000);
        seq.take_actions();
        seq.feed_text("KD9TAW DE W1XYZ R 2M EPA 2M EPA K\n", 30_000);
        assert_ne!(
            seq.state(),
            SeqState::Confirmed,
            "2M is not an ARRL Field Day class"
        );
    }

    #[test]
    fn sp_casual_full_qso() {
        let mut seq = casual_seq();
        seq.answer("W1AW", 0);
        assert_eq!(seq.state(), SeqState::Answering);
        let s = sends(&seq.take_actions());
        assert!(s[0].contains("W1AW DE KD9TAW"), "answer: {}", s[0]);

        // The runner comes back with his exchange.
        seq.feed_text(
            "KD9TAW DE W1AW UR RST 599 599 NAME BOB QTH BOSTON HW KD9TAW DE W1AW KN\n",
            15_000,
        );
        assert_eq!(seq.state(), SeqState::ExchangeSent);
        let s = sends(&seq.take_actions());
        assert!(s[0].contains("NAME ALEX"), "my exchange: {}", s[0]);

        // He confirms; we log and send our closing.
        seq.feed_text("KD9TAW QSL TU 73 DE W1AW SK\n", 35_000);
        assert_eq!(seq.state(), SeqState::Confirmed);
        let a = seq.take_actions();
        let l = logs(&a);
        assert_eq!(l.len(), 1);
        assert_eq!(l[0].0, "W1AW");
        assert_eq!(field(&l[0].1, "RST"), Some("599"));
        assert_eq!(field(&l[0].1, "NAME"), Some("BOB"));
        assert!(!sends(&a).is_empty(), "a closing 73 goes out");

        // Closing keyed → done.
        seq.on_tx_complete(40_000);
        assert_eq!(seq.state(), SeqState::Done);
    }

    #[test]
    fn sp_fieldday_full_qso() {
        let mut seq = fd_seq();
        seq.answer("W9ABC", 0);
        seq.take_actions();

        seq.feed_text("KD9TAW DE W9ABC 3A IL 3A IL K\n", 15_000);
        assert_eq!(seq.state(), SeqState::ExchangeSent);
        let s = sends(&seq.take_actions());
        assert!(s[0].contains("2A WI"), "my fd exchange: {}", s[0]);

        seq.feed_text("KD9TAW QSL TU DE W9ABC K\n", 35_000);
        assert_eq!(seq.state(), SeqState::Confirmed);
        let l = logs(&seq.take_actions());
        assert_eq!(l.len(), 1);
        assert_eq!(l[0].0, "W9ABC");
        assert_eq!(field(&l[0].1, "CLASS"), Some("3A"));
        assert_eq!(field(&l[0].1, "SECTION"), Some("IL"));
    }

    // -- Garbled copy --

    #[test]
    fn figs_garble_rst_too_normalizes_to_599() {
        let mut seq = casual_seq();
        seq.start_cq(0);
        seq.feed_text("KD9TAW DE W1AW W1AW K\n", 10_000);
        seq.take_actions();
        // Lost FIGS: 599 prints as TOO on the letters plane.
        seq.feed_text("KD9TAW DE W1AW R UR RST TOO TOO NAME BOB K\n", 30_000);
        assert_eq!(seq.state(), SeqState::Confirmed);
        let l = logs(&seq.take_actions());
        assert_eq!(field(&l[0].1, "RST"), Some("599"));
    }

    #[test]
    fn cut_number_5nn_normalizes_to_599() {
        let mut seq = casual_seq();
        seq.start_cq(0);
        seq.feed_text("KD9TAW DE W1AW W1AW K\n", 10_000);
        seq.take_actions();
        seq.feed_text("KD9TAW DE W1AW R 5NN 5NN NAME BOB K\n", 30_000);
        assert_eq!(seq.state(), SeqState::Confirmed);
        let l = logs(&seq.take_actions());
        assert_eq!(field(&l[0].1, "RST"), Some("599"));
    }

    #[test]
    fn figs_garble_class_ea_normalizes_to_3a() {
        let mut seq = fd_seq();
        seq.start_cq(0);
        seq.feed_text("W5DEF W5DEF K\n", 10_000);
        seq.take_actions();
        // "3A" with a lost FIGS prints as "EA".
        seq.feed_text("KD9TAW DE W5DEF R EA WI EA WI K\n", 30_000);
        assert_eq!(seq.state(), SeqState::Confirmed);
        let l = logs(&seq.take_actions());
        assert_eq!(field(&l[0].1, "CLASS"), Some("3A"));
        assert_eq!(field(&l[0].1, "SECTION"), Some("WI"));
    }

    #[test]
    fn fuzzed_mycall_low_confidence_matches() {
        let mut seq = casual_seq();
        seq.start_cq(0);
        seq.take_actions();
        // "KD9TAW" copied as "KD9TAQ" — but the demod flagged the Q shaky.
        let mut line = chars("KD9TAQ DE W1AW K\n", 1.0);
        line[5].confidence = 0.3; // the Q
        seq.feed(&line, 10_000);
        assert_eq!(seq.state(), SeqState::ExchangeSent);
        assert_eq!(seq.peer(), Some("W1AW"));
    }

    #[test]
    fn fuzzed_mycall_high_confidence_is_a_different_station() {
        let mut seq = casual_seq();
        seq.start_cq(0);
        seq.take_actions();
        // Same garble, but every char decoded solid: that really is KD9TAQ —
        // someone else's QSO. Stay on CQ.
        seq.feed(&chars("KD9TAQ DE W1AW K\n", 1.0), 10_000);
        assert_eq!(seq.state(), SeqState::CallingCq);
        assert!(seq.take_actions().is_empty());
    }

    #[test]
    fn dropped_char_in_mycall_matches() {
        let mut seq = casual_seq();
        seq.start_cq(0);
        seq.take_actions();
        // A dropped character never printed, so there is no confidence to
        // consult — one deletion is always forgiven.
        seq.feed_text("KD9TW DE W1AW K\n", 10_000);
        assert_eq!(seq.state(), SeqState::ExchangeSent);
        assert_eq!(seq.peer(), Some("W1AW"));
    }

    #[test]
    fn noise_floor_junk_is_confidence_gated() {
        let mut seq = casual_seq();
        seq.start_cq(0);
        seq.take_actions();
        // A doubled plausible call, but decoded at the noise floor.
        seq.feed(&chars("W1XXX W1XXX K\n", 0.1), 10_000);
        assert_eq!(seq.state(), SeqState::CallingCq);
        assert!(seq.take_actions().is_empty());
    }

    #[test]
    fn another_stations_cq_is_not_an_answer() {
        let mut seq = casual_seq();
        seq.start_cq(0);
        seq.take_actions();
        seq.feed_text("CQ CQ DE W5XYZ W5XYZ K\n", 10_000);
        assert_eq!(seq.state(), SeqState::CallingCq, "his CQ is not my caller");
        // Nor is someone answering a third station.
        seq.feed_text("W9AAA DE W5BBB W5BBB K\n", 12_000);
        assert_eq!(seq.state(), SeqState::CallingCq);
        assert!(seq.take_actions().is_empty());
    }

    #[test]
    fn sp_ignores_runner_working_someone_else() {
        let mut seq = casual_seq();
        seq.answer("W1AW", 0);
        seq.take_actions();
        seq.feed_text("W9XYZ DE W1AW UR RST 599 599 NAME BOB K\n", 15_000);
        assert_eq!(
            seq.state(),
            SeqState::Answering,
            "that exchange was not for us"
        );
        assert!(seq.take_actions().is_empty());
    }

    #[test]
    fn exchange_accumulates_across_transmissions() {
        let mut seq = fd_seq();
        seq.start_cq(0);
        seq.feed_text("W1XYZ W1XYZ K\n", 10_000);
        seq.take_actions();
        // First over: class copied, section lost in a burst of static.
        seq.feed_text("KD9TAW DE W1XYZ R 4A K\n", 30_000);
        assert_eq!(
            seq.state(),
            SeqState::ExchangeSent,
            "incomplete: keep waiting"
        );
        // Timeout → AGN, but the window (and the copied 4A) survives.
        seq.tick(65_000);
        let s = sends(&seq.take_actions());
        assert!(s[0].contains("AGN"), "agn: {}", s[0]);
        // Second over fills in the section — the QSO completes.
        seq.feed_text("4A WI K\n", 80_000);
        assert_eq!(seq.state(), SeqState::Confirmed);
        let l = logs(&seq.take_actions());
        assert_eq!(field(&l[0].1, "CLASS"), Some("4A"));
        assert_eq!(field(&l[0].1, "SECTION"), Some("WI"));
    }

    // -- Timeouts, AGN, abort --

    #[test]
    fn runner_timeout_sends_agn_then_aborts_back_to_cq() {
        let mut seq = fd_seq();
        seq.start_cq(0);
        seq.feed_text("W1XYZ W1XYZ K\n", 1_000);
        seq.take_actions();
        assert_eq!(seq.state(), SeqState::ExchangeSent);

        // Cycles 1 and 2: AGN. Cycle 3 (max_repeats): abort → back to CQ.
        seq.tick(40_000);
        let s = sends(&seq.take_actions());
        assert!(s[0].contains("AGN"), "first agn: {}", s[0]);
        seq.tick(80_000);
        let s = sends(&seq.take_actions());
        assert!(s[0].contains("AGN"), "second agn: {}", s[0]);
        seq.tick(120_000);
        let a = seq.take_actions();
        assert!(a.contains(&Action::Abort), "third cycle aborts");
        assert_eq!(seq.state(), SeqState::CallingCq, "runner falls back to CQ");
        assert!(
            sends(&a).iter().any(|t| t.contains("CQ")),
            "a fresh CQ goes out"
        );
        assert_eq!(seq.peer(), None);
    }

    #[test]
    fn sp_timeout_repeats_call_then_aborts_to_idle() {
        let mut seq = casual_seq();
        seq.answer("W1AW", 0);
        seq.take_actions();

        // Nothing heard at all → repeat the answering call, not AGN.
        seq.tick(40_000);
        let s = sends(&seq.take_actions());
        assert!(s[0].contains("W1AW DE KD9TAW"), "repeat the call: {}", s[0]);
        seq.tick(80_000);
        seq.take_actions();
        seq.tick(120_000);
        let a = seq.take_actions();
        assert!(a.contains(&Action::Abort));
        assert_eq!(seq.state(), SeqState::Idle, "S&P gives up to Idle");
    }

    #[test]
    fn peer_agn_request_resends_exchange_without_burning_budget() {
        let mut seq = fd_seq();
        seq.answer("W9ABC", 0);
        seq.feed_text("KD9TAW DE W9ABC 3A IL 3A IL K\n", 15_000);
        let sent = sends(&seq.take_actions());
        let my_exchange = sent.last().unwrap().clone();

        seq.feed_text("KD9TAW DE W9ABC AGN AGN PSE K\n", 40_000);
        let s = sends(&seq.take_actions());
        assert_eq!(s, vec![my_exchange], "the same exchange goes out again");
        assert_eq!(seq.state(), SeqState::ExchangeSent);
    }

    /// ⭐ **`timeout_ms` IS the listen window — the claim the engine's wiring test rests on.**
    ///
    /// The engine test asserts a number reached `seq.cfg`; that is only worth something if the
    /// number changes what the machine does, and until #304 every test in this file used the
    /// one default, so nothing here would have noticed `tick` reading a constant instead.
    ///
    /// Both halves are read off the SAME clock, which is the positive control: 15 001 ms is a
    /// fresh CQ on a 15 s window and silence on the 30 s default, so it is the window that
    /// moved the observable and not the tick.
    #[test]
    fn the_listen_window_is_what_decides_when_the_cq_repeats() {
        let mut short = casual_seq();
        short.cfg.timeout_ms = 15_000;
        short.start_cq(0);
        short.take_actions(); // the operator's first CQ

        short.tick(14_999);
        assert!(
            sends(&short.take_actions()).is_empty(),
            "repeated inside its own listen window"
        );
        short.tick(15_001);
        assert!(
            sends(&short.take_actions())
                .iter()
                .any(|t| t.contains("CQ")),
            "a 15 s window did not repeat at 15 s"
        );

        // POSITIVE CONTROL — the shipped window, same clock, nothing yet.
        let mut shipped = casual_seq();
        assert_eq!(shipped.cfg.timeout_ms, 30_000);
        shipped.start_cq(0);
        shipped.take_actions();
        shipped.tick(15_001);
        assert!(
            sends(&shipped.take_actions()).is_empty(),
            "the default window repeated at 15 s, so the test above proves nothing"
        );
        shipped.tick(30_001);
        assert!(
            sends(&shipped.take_actions())
                .iter()
                .any(|t| t.contains("CQ")),
            "the default window did not repeat at 30 s either — the tick is broken"
        );
    }

    /// The other knob, same argument. A budget of 2 aborts the contact one cycle EARLIER than
    /// the shipped 3, and the control is the shipped machine still sending its second `AGN` on
    /// the same tick.
    #[test]
    fn the_repeat_budget_is_what_decides_when_a_contact_is_given_up() {
        let mut tight = fd_seq();
        tight.cfg.max_repeats = 2;
        tight.start_cq(0);
        tight.feed_text("W1XYZ W1XYZ K\n", 1_000);
        tight.take_actions();
        tight.tick(40_000); // cycle 1: AGN
        assert!(sends(&tight.take_actions())[0].contains("AGN"));
        tight.tick(80_000); // cycle 2 == the budget: give up
        assert!(
            tight.take_actions().contains(&Action::Abort),
            "a budget of 2 did not abort on its second cycle"
        );

        // POSITIVE CONTROL — the shipped budget is still mid-contact on that same tick.
        let mut shipped = fd_seq();
        assert_eq!(shipped.cfg.max_repeats, 3);
        shipped.start_cq(0);
        shipped.feed_text("W1XYZ W1XYZ K\n", 1_000);
        shipped.take_actions();
        shipped.tick(40_000);
        shipped.take_actions();
        shipped.tick(80_000);
        let a = shipped.take_actions();
        assert!(
            !a.contains(&Action::Abort),
            "the shipped budget aborted on the same tick, so the test above proves nothing"
        );
        assert!(
            sends(&a)[0].contains("AGN"),
            "it sends its second AGN instead"
        );
    }

    #[test]
    fn cq_repeats_forever_without_abort() {
        let mut seq = casual_seq();
        seq.start_cq(0);
        seq.take_actions();
        for n in 1..=10u64 {
            seq.tick(n * 40_000);
            let a = seq.take_actions();
            assert!(!a.contains(&Action::Abort), "CQ never aborts");
            assert!(sends(&a)[0].contains("CQ"));
        }
        assert_eq!(seq.state(), SeqState::CallingCq);
    }

    #[test]
    fn on_tx_complete_restarts_the_reply_timer() {
        let mut seq = fd_seq();
        seq.start_cq(0);
        seq.feed_text("W1XYZ W1XYZ K\n", 0);
        seq.take_actions();
        // The exchange took 25 s to key; the engine reports TX end.
        seq.on_tx_complete(25_000);
        seq.tick(30_500); // 30.5 s after emission, but only 5.5 s after TX end
        assert!(seq.take_actions().is_empty(), "timer runs from tx end");
        seq.tick(56_000);
        let s = sends(&seq.take_actions());
        assert!(s[0].contains("AGN"));
    }

    #[test]
    fn operator_abort_is_silent() {
        let mut seq = casual_seq();
        seq.answer("W1AW", 0);
        seq.take_actions();
        seq.abort();
        assert_eq!(seq.state(), SeqState::Idle);
        assert!(seq.take_actions().is_empty());
    }

    // -- The contest seam --

    #[test]
    fn serial_schema_parses_without_engine_changes() {
        use crate::contest::{AdifTags, FieldSpec, RoleSelector, RoleSpec, SerialScope};
        static SERIAL_FIELDS: &[FieldSpec] = &[
            FieldSpec {
                key: "RST",
                adif: AdifTags {
                    rcvd: Some("RST_RCVD"),
                    sent: Some("RST_SENT"),
                },
                label: None,
                required: true,
                source: "setting:fd_class",
                kind: FieldKind::Rst { digits: 3 },
            },
            FieldSpec {
                key: "SERIAL",
                adif: AdifTags {
                    rcvd: Some("SRX"),
                    sent: Some("STX"),
                },
                label: None,
                required: true,
                source: "setting:fd_section",
                kind: FieldKind::Serial {
                    scope: SerialScope::PerContest,
                },
            },
        ];
        static SERIAL_ROLES: &[RoleSpec] = &[RoleSpec {
            id: "",
            selector: RoleSelector::Always,
            sends: &["RST", "SERIAL"],
            receives: &["RST", "SERIAL"],
            constant_sent: &[],
        }];
        static SERIAL_SCHEMA: ExchangeSpec = ExchangeSpec {
            name: "test-serial",
            fields: SERIAL_FIELDS,
            roles: SERIAL_ROLES,
        };
        let mut seq = RttySeq::new(MYCALL, &SERIAL_SCHEMA, &[("RST", "599")]);
        seq.start_cq(0);
        seq.feed_text("KD9TAW DE W1AW W1AW K\n", 10_000);
        seq.take_actions();
        // Both 599 repeats are claimed by RST, so the serial takes 001.
        seq.feed_text("KD9TAW DE W1AW 599 599 001 001 K\n", 30_000);
        assert_eq!(seq.state(), SeqState::Confirmed);
        let l = logs(&seq.take_actions());
        assert_eq!(field(&l[0].1, "RST"), Some("599"));
        assert_eq!(field(&l[0].1, "SERIAL"), Some("001"));
    }

    /// ⭐ **A serial is issued once per CONTACT, not once per render.**
    ///
    /// A run renders its exchange three times to one station — the exchange itself and
    /// two AGN repeats — and all three must carry the SAME number. Under the naive
    /// "every render advances it" rule the second over sends a different serial from
    /// the first, and the second is the one the other operator copies: exactly the
    /// cross-check error the not-reused ruling exists to prevent, inverted.
    #[test]
    fn a_serial_is_issued_once_per_contact_not_once_per_render() {
        let mut seq = serial_seq();
        seq.start_cq(0);
        // A CQ has no peer: it shows the next number to be issued and issues nothing.
        assert_eq!(serials(&seq.take_actions()), vec!["001"], "the CQ");
        seq.feed_text("KD9TAW DE W1AW W1AW K\n", 10_000);
        assert_eq!(serials(&seq.take_actions()), vec!["001"], "the exchange");
        seq.tick(70_000);
        assert_eq!(serials(&seq.take_actions()), vec!["001"], "the first AGN");
        seq.tick(140_000);
        assert_eq!(serials(&seq.take_actions()), vec!["001"], "the second AGN");
        // POSITIVE CONTROL — a counter that never moved would pass all of the above.
        // The contact completes, and the NEXT station gets the next number.
        seq.feed_text("KD9TAW DE W1AW 599 599 K\n", 150_000);
        seq.take_actions();
        seq.start_cq(200_000);
        // The next CQ already shows 002 — the completed contact's number is spent.
        assert_eq!(serials(&seq.take_actions()), vec!["002"], "the next CQ");
        seq.feed_text("KD9TAW DE K1ABC K1ABC K\n", 210_000);
        assert_eq!(
            serials(&seq.take_actions()),
            vec!["002"],
            "a second contact reused the first one's serial"
        );
    }

    /// The other half of "issued, not logged": the sign-off describes THIS contact.
    ///
    /// The shipped code incremented inside `log_and_close` and rendered the sign-off
    /// afterwards, so a `{SERIAL}` in a sign-off template already signed off with the
    /// next contact's number — 002 for the contact that sent 001.
    #[test]
    fn the_sign_off_carries_this_contacts_serial_not_the_next_ones() {
        let mut seq = serial_seq();
        seq.start_cq(0);
        seq.feed_text("KD9TAW DE W1AW W1AW K\n", 10_000);
        seq.take_actions();
        seq.feed_text("KD9TAW DE W1AW 599 599 K\n", 30_000);
        assert_eq!(seq.state(), SeqState::Confirmed);
        assert_eq!(
            serials(&seq.take_actions()),
            vec!["001"],
            "the sign-off did not carry the serial this contact was issued"
        );
    }

    /// A serial sent into a FAILED contact is not reused: a gap is invisible to every
    /// log checker, while the same number sent to two stations is an error against
    /// both.
    #[test]
    fn an_aborted_contacts_serial_is_skipped_rather_than_reused() {
        let mut seq = serial_seq();
        seq.answer("W1AW", 0);
        assert_eq!(serials(&seq.take_actions()), vec!["001"]);
        seq.abort();
        seq.answer("K1ABC", 10_000);
        assert_eq!(
            serials(&seq.take_actions()),
            vec!["002"],
            "the next contact took the abandoned contact's number"
        );
    }

    /// ⭐ **The sequencer's serial run cannot reach the air in the shipped app, and
    /// THAT is why its reset-to-1 on restart is not the defect it reads as.**
    ///
    /// [`next_serial`](RttySeq::next_serial) starts at 1 in [`RttySeq::new`] and a
    /// restart therefore re-issues numbers a previous session already handed out —
    /// mechanically the same shape as the contest-session reset fixed on 2026-09-20.
    /// The consequence is not: a number this machine issues is observable in exactly
    /// one place, the `{SERIAL}` token of a rendered template, and **no template the
    /// engine can build contains one**. [`Templates::for_spec`] returns
    /// [`Templates::field_day`] or [`Templates::casual`] and nothing else; neither
    /// carries the token. Every `{SERIAL}` in this file below the `cfg(test)` line is
    /// a fixture that overrides BOTH the spec and the template set, and the engine's
    /// own door refuses to build anything else — `set_rtty_auto` constructs the
    /// sequencer with `contest::field_day(event)` or `contest::casual()`, and
    /// `rtty_auto_contest_gate` refuses every other contest outright.
    ///
    /// The other half, and it is why the logbook is not a second surface:
    /// [`Action::LogQso`] carries the PEER's copied exchange, never the issued value,
    /// so the number cannot reach a row either.
    ///
    /// ⚠️ **This is a gate, not a record of a green run.** Put `{SERIAL}` in a shipped
    /// template — a serial-bearing RTTY contest is the obvious reason to — and this
    /// goes red, because the counter's restart reset becomes visible the same day.
    /// Wire the run's continuation across a restart FIRST; the counter is private
    /// state with no accessor, so the restore has to be designed with it.
    #[test]
    fn no_shipped_exchange_lets_the_sequencer_put_a_serial_on_the_air() {
        // A restart IS a fresh `RttySeq::new` — `set_rtty_auto(true)` builds one from
        // settings and merges nothing back. So the question "does a restart re-issue a
        // number?" is exactly "does a cold session send what a warm one sends?", and
        // the peer is held fixed so a serial is the only thing that COULD differ.
        let warm_then_cold = |build: fn() -> RttySeq| {
            let mut warm = build();
            for (i, call) in ["W1AW", "K1ABC", "N0XYZ"].iter().enumerate() {
                warm.answer(call, i as u64 * 1_000);
                warm.take_actions();
                warm.abort();
            }
            warm.answer("W9ZZZ", 9_000);
            let warm_sends = sends(&warm.take_actions());

            let mut cold = build();
            cold.answer("W9ZZZ", 0);
            (warm_sends, sends(&cold.take_actions()))
        };

        for (what, build) in [
            ("casual", casual_seq as fn() -> RttySeq),
            ("ARRL Field Day", fd_seq as fn() -> RttySeq),
            ("Winter Field Day", wfd_seq as fn() -> RttySeq),
        ] {
            let (warm, cold) = warm_then_cold(build);
            // Two empty vectors are equal, and a harness that compared them would pass
            // this leg while seeing nothing at all.
            assert!(!warm.is_empty(), "{what}: the fourth contact sent nothing");
            assert_eq!(
                warm, cold,
                "{what}: three contacts moved something the fourth one SENDS — a serial \
                 reached the air, and the restart reset is now a live defect"
            );
        }

        // POSITIVE CONTROL — the same harness, on the fixture whose templates DO carry
        // `{SERIAL}`. Without this, a harness that compared two empty vectors would
        // pass all three legs above and prove nothing at all.
        let (warm, cold) = warm_then_cold(serial_seq);
        assert_ne!(
            warm, cold,
            "the harness cannot see a serial even when every template renders one"
        );
    }

    /// The `{SERIAL}` token out of every send, in order — the whole of what these
    /// three tests assert about.
    fn serials(actions: &[Action]) -> Vec<String> {
        sends(actions)
            .iter()
            .filter_map(|t| t.split("NR ").nth(1))
            .map(|t| t.chars().take(3).collect())
            .collect()
    }

    /// A one-slot exchange whose every template carries `{SERIAL}` — the shape
    /// Sweepstakes and CQ WPX have and neither Field Day event does.
    fn serial_seq() -> RttySeq {
        use crate::contest::{AdifTags, FieldSpec, RoleSelector, RoleSpec};
        static F: &[FieldSpec] = &[FieldSpec {
            key: "RST",
            adif: AdifTags {
                rcvd: Some("RST_RCVD"),
                sent: Some("RST_SENT"),
            },
            label: None,
            required: true,
            source: "",
            kind: FieldKind::Rst { digits: 3 },
        }];
        static R: &[RoleSpec] = &[RoleSpec {
            id: "",
            selector: RoleSelector::Always,
            sends: &["RST"],
            receives: &["RST"],
            constant_sent: &[],
        }];
        static S: ExchangeSpec = ExchangeSpec {
            name: "serial-repeat",
            fields: F,
            roles: R,
        };
        let mut seq = RttySeq::new(MYCALL, &S, &[("RST", "599")]);
        seq.templates = Templates {
            cq: "CQ TEST DE {MYCALL} NR {SERIAL} K".into(),
            answer: "{CALL} DE {MYCALL} NR {SERIAL} K".into(),
            exchange: "{CALL} DE {MYCALL} {RST} NR {SERIAL} K".into(),
            agn: "{CALL} DE {MYCALL} AGN NR {SERIAL} K".into(),
            sign_off: "{CALL} TU DE {MYCALL} NR {SERIAL} K".into(),
        };
        seq
    }

    // -- Pattern helpers --

    #[test]
    fn find_cq_forms() {
        assert_eq!(find_cq("CQ CQ CQ DE W1AW W1AW K").as_deref(), Some("W1AW"));
        assert_eq!(find_cq("CQ FD DE W9XYZ W9XYZ").as_deref(), Some("W9XYZ"));
        assert_eq!(
            find_cq("CQ DE W1AW K\nCQ CQ DE K5LLL K").as_deref(),
            Some("K5LLL"),
            "newest CQ wins"
        );
        assert_eq!(find_cq("KD9TAW DE W1AW UR 599"), None);
        assert_eq!(find_cq("CQ CQ 599 599"), None, "prosigns are not calls");
    }

    #[test]
    fn partial_trailing_token_is_not_matched_early() {
        let mut seq = casual_seq();
        seq.start_cq(0);
        seq.take_actions();
        // The caller's line is still mid-decode: "W1A" must not be taken as a
        // (fuzzed) call before its last characters arrive.
        seq.feed_text("KD9TAW DE W1A", 10_000);
        assert_eq!(seq.state(), SeqState::CallingCq);
        seq.feed_text("W K\n", 10_500);
        assert_eq!(seq.state(), SeqState::ExchangeSent);
        assert_eq!(seq.peer(), Some("W1AW"));
    }

    /// `digits: 0` must refuse, not panic. Batch 0 generalised `normalize_rst` from a fixed
    /// length of 3 to a caller-supplied `digits`, which moved the non-empty guarantee out of the
    /// function and into a `contest::FieldKind::Rst { digits }` that does not carry it. Found by
    /// the batch-0 review as a latent index-out-of-bounds; unreachable from any shipped ruleset,
    /// which is exactly why it needs a test rather than a comment.
    #[test]
    fn an_rst_of_zero_digits_is_refused_rather_than_panicking() {
        assert_eq!(normalize_rst("", 0), None);
        assert_eq!(normalize_rst("599", 0), None);
    }

    #[test]
    fn rst_normalization_table() {
        assert_eq!(normalize_rst("599", 3).as_deref(), Some("599"));
        assert_eq!(normalize_rst("5NN", 3).as_deref(), Some("599"));
        assert_eq!(normalize_rst("TOO", 3).as_deref(), Some("599"));
        assert_eq!(normalize_rst("T99", 3).as_deref(), Some("599"));
        assert_eq!(normalize_rst("579", 3).as_deref(), Some("579"));
        assert_eq!(normalize_rst("PET", 3), None, "035 is not a valid RST");
        assert_eq!(normalize_rst("899", 3), None, "readability tops out at 5");
        assert_eq!(normalize_rst("59", 3), None);
        assert_eq!(normalize_rst("BOB", 3), None, "B is not a garble digit");
    }

    // -- The Pattern subset --

    #[test]
    fn the_pattern_subset_parses_the_two_shapes_2_2_names() {
        // Field Day / Winter FD class designator.
        assert!(matches!(
            parse_pattern("^[0-9]{1,2}[ABCDEF]$"),
            Some(Tolerance::DigitsThenLetter {
                min: 1,
                max: 2,
                letters: "ABCDEF"
            })
        ));
        // Sweepstakes Check — not shipped yet, parsed correctly now.
        assert!(matches!(
            parse_pattern("^[0-9]{2}$"),
            Some(Tolerance::Digits { min: 2, max: 2 })
        ));
    }

    /// A pattern outside the subset must be REFUSED, not approximated. An
    /// approximating matcher logs values nobody sent.
    #[test]
    fn the_pattern_subset_refuses_everything_else() {
        for re in [
            "[0-9]{2}",             // unanchored
            "^[0-9]{2}",            // no tail anchor
            "^[a-z]{2}$",           // lowercase class
            "^[0-9]+$",             // quantifier outside the subset
            "^[0-9]{1,2}[A-F]{2}$", // repeated letter class
            "^(3A|2B)$",            // alternation
            "",
        ] {
            assert!(parse_pattern(re).is_none(), "{re:?} must be refused");
        }
    }

    /// POSITIVE CONTROL for the refusal list above: a refusal test that refuses
    /// everything proves nothing. The one shape the shipped exchange uses MUST parse.
    #[test]
    fn the_pattern_refusal_control_accepts_the_shipped_pattern() {
        assert!(parse_pattern("^[0-9]{1,2}[ABCDEF]$").is_some());
    }
}
