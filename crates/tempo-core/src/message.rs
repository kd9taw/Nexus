//! Standard FT1 QSO messages (build + parse).
//!
//! FT1 reuses the WSJT-X 77-bit message formats. The forms Tempo's
//! auto-sequencer uses all take the shape `<TO> <FROM> <PAYLOAD>` (plus the
//! `CQ <CALL> <GRID>` form, and both with no payload at all, #512), where PAYLOAD is one of:
//! a 4-character Maidenhead grid, a signal report (`-10`, `+05`), a rogered
//! report (`R-12`), or `RR73` / `RRR` / `73`. These all round-trip verbatim
//! through the modem (verified against the FT1 packer).

use modes::wsjt77::pack::chkcall_ok;

/// A parsed/buildable standard QSO message.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Msg {
    /// `CQ <de> <grid>`
    Cq {
        de: String,
        grid: String,
        /// Directed-CQ token between "CQ" and the call ("DX", "NA", "POTA",
        /// "TEST", a 3-digit kHz like "040", …). Empty = a plain CQ. WSJT-X
        /// preserves and re-emits it; dropping it silently rewrote operators'
        /// directed calls into plain ones.
        dir: String,
    },
    /// `<to> <de> <grid>` — reply to a CQ / call with grid.
    Grid {
        to: String,
        de: String,
        grid: String,
    },
    /// `<to> <de> <snr>` — signal report.
    Report { to: String, de: String, snr: i32 },
    /// `<to> <de> R<snr>` — rogered signal report.
    RReport { to: String, de: String, snr: i32 },
    /// `<to> <de> RR73`
    Rr73 { to: String, de: String },
    /// `<to> <de> RRR`
    Rrr { to: String, de: String },
    /// `<to> <de> 73`
    Bye73 { to: String, de: String },
    /// ARRL Field Day exchange: `<to> <de> [R] <class> <section>`
    /// (e.g. `W9XYZ K2DEF 3A WI` or `W9XYZ K2DEF R 3A WI`).
    FieldDay {
        to: String,
        de: String,
        roger: bool,
        class: String,
        section: String,
    },
    /// Free text or anything not recognized as a standard form.
    Other(String),
}

/// Valid signal-report range for standard messages — WSJT-X's report field runs
/// from the -50/-31 specials region up to +49. A numeric token outside this range
/// is NOT a report (so a stray "R73" is free text, not a phantom +73 dB report).
pub const REPORT_MIN: i32 = -50;
pub const REPORT_MAX: i32 = 49;

/// True when `n` is a plausible signal report (within [`REPORT_MIN`]..=[`REPORT_MAX`]).
pub fn is_report(n: i32) -> bool {
    (REPORT_MIN..=REPORT_MAX).contains(&n)
}

/// Format a signal report the way WSJT-X does: sign + two digits. Clamped to the
/// valid report ceiling (+49) so a strong-signal report like +35 is faithful
/// (the old +30 cap truncated it); the floor stays at the practical decode floor.
pub fn fmt_report(snr: i32) -> String {
    format!("{:+03}", snr.clamp(-30, REPORT_MAX))
}

/// The base callsign for matching — uppercased, with a portable prefix/suffix
/// stripped (`W9XYZ/4` → `W9XYZ`, `KH8/W1AW` → `W1AW`). Used so an "addressed to me" /
/// "from the DX" test still works under compound/portable operation instead of
/// silently stalling the QSO.
///
/// **NOT a transcription of WSJT-X's `Radio::base_callsign`**, though this comment claimed
/// to be one until the differential gate measured it. Upstream splits on the FIRST `/` and
/// keeps the LONGER side, so `W1AW/PORTABLE` → `PORTABLE` and `AA1A/QRPP` → `QRPP`: an
/// operator announcing how he is operating gets matched under the announcement. The rule
/// below keeps the last callsign-shaped segment instead, which is the right answer for the
/// job this function actually has. Deliberate, and now recorded — every divergence is
/// enumerated in `tests/wsjtx_predicate_differential.rs`, which fails both when a new one
/// appears and when a declared one quietly goes away.
pub fn base_call(call: &str) -> String {
    // Strip an i3=4 hashed-call wrapper (`<W9XYZ>`, or the unresolved `<...>`) first, so
    // a hashed call matches its plain form in the addressed-to-me / from-the-DX tests.
    let up = call
        .trim()
        .trim_start_matches('<')
        .trim_end_matches('>')
        .trim()
        .to_ascii_uppercase();
    if !up.contains('/') {
        return up;
    }
    // The base is the '/'-segment shaped like a full call — a letter that comes
    // AFTER a digit (W1AW, W9XYZ) — unlike a bare prefix (KH8) or affix (P, MM, 4).
    let looks_full = |s: &str| {
        let b = s.as_bytes();
        b.iter()
            .position(|c| c.is_ascii_digit())
            .map(|d| b[d + 1..].iter().any(|c| c.is_ascii_alphabetic()))
            .unwrap_or(false)
    };
    // Prefer the LAST full-looking segment: for prefix-portable (KH8/W1AW,
    // VP2E/AA9A) the home call comes last; for suffix-portable (W9XYZ/P, /4) the
    // affix isn't full-looking so the home call (first) still wins.
    up.split('/')
        .rfind(|s| looks_full(s))
        .or_else(|| {
            up.split('/')
                .filter(|s| !s.is_empty())
                .max_by_key(|s| s.len())
        })
        .map(|s| s.to_string())
        .unwrap_or(up)
}

/// Two callsigns refer to the same station — base-call (portable) and
/// case-insensitive comparison, the WSJT-X way.
pub fn same_call(a: &str, b: &str) -> bool {
    base_call(a) == base_call(b)
}

/// Where `call` says its station is, beside the call itself: every part that is not its base call
/// ([`base_call`]) nor what any station signs where it is licensed (/P, /M, /QRP, a call-area
/// digit), upper-cased. `KH6/K1ABC` is at `KH6`, `K1ABC/W4` at `W4`, `K1ABC/MM` at `MM`; empty for
/// `K1ABC` and `K1ABC/P`.
pub fn signed_place(call: &str) -> String {
    let base = base_call(call);
    unhash_call(call)
        .to_ascii_uppercase()
        .split('/')
        .filter(|part| *part != base && !matches!(*part, "P" | "M" | "QRP"))
        .filter(|part| !(part.len() == 1 && part.as_bytes()[0].is_ascii_digit()))
        .collect::<Vec<_>>()
        .join("/")
}

/// Whether `a` and `b` are one station at one place: the same base call, signed from the same
/// place ([`signed_place`]). KH6/K1ABC, K1ABC/VE3 and K1ABC/MM are somewhere K1ABC is not. What a
/// park's spot, a contact held for the operator, and a grid logged before ([`super::logbook::hot`])
/// are matched by.
pub fn same_station_place(a: &str, b: &str) -> bool {
    same_call(a, b) && signed_place(a) == signed_place(b)
}

/// `to` names `mycall` WHOLE: letter for letter, case ignored, a hashed form's brackets dropped
/// (`<PJ4/K1ABC>` is PJ4/K1ABC, `<K1ABC>` is K1ABC) and never reduced to a base call, so
/// `K1ABC/P` is not K1ABC. Never the unresolved `<...>`.
///
/// ⚠️ The test for a NEW caller to my CQ, not for a reply inside a contact ([`same_call`]).
/// WSJT-X 3.0.2 answers a caller to its CQ only when the decode, brackets dropped
/// (`mainwindow.cpp` 6415), holds `" " + my_callsign() + " "` (CQ: First, 7021; CQ: Max Dist,
/// 7041), and `for_us` (7276-7285) turns away a caller to "the same base call as ours but
/// different prefix or suffix". Its partner's replies it takes by base call (7546, 9048-9055).
pub fn names_whole_call(to: &str, mycall: &str) -> bool {
    unhash_call(to).eq_ignore_ascii_case(mycall.trim())
}

/// `de`, a caller's call, IS my own base call: letter for letter, case ignored, a hashed form's
/// brackets dropped. A CQ run never answers such a caller.
///
/// ⛔ WSJT-X 3.0.2's own rule, exactly: `processMessage` returns at once on
/// `m_bDoubleClicked && hiscall==m_baseCall` (`widgets/mainwindow.cpp` 8977), and every path
/// that answers a caller while calling CQ sets `m_bDoubleClicked` first (CQ: First 7024, CQ: Max
/// Dist 7054). `hiscall` is the decode's second word (`deCallAndGrid`,
/// `Decoder/decodedtext.cpp` 212-224) with the brackets dropped (66), and it is compared whole,
/// not by base: as KD9TAW, a caller signing `KD9TAW/P` is not refused. `m_baseCall` is
/// `Radio::base_callsign(my_callsign)`, which [`base_call`] stands in for; where the two differ
/// (an affix longer than the call, `W1AW/PORTABLE`) is enumerated in its own doc.
pub fn is_my_base_call(de: &str, mycall: &str) -> bool {
    unhash_call(de).eq_ignore_ascii_case(&base_call(mycall))
}

/// The station a DUAL frame rogers and the station that sent it: `(K1ABC, K5MGY)` for
/// `K1ABC RR73; W9XYZ <K5MGY> -08`, the two-payload message a DXpedition Fox or an MSHV
/// multi-answer station sends (`i3=0 n3=1`). The sender is message word 2, brackets dropped.
/// `None` for anything else.
///
/// WSJT-X 3.0.2's shape, exactly: `DecodedText::messageWords` matches the decode, brackets
/// removed, against `tokens_re` (`Decoder/decodedtext.cpp:14-46`), whose optional leading group
/// `(?<dual>[A-Z0-9/]+)\sRR73;\s` is message word 1; the dual arm of `processMessage` then wants
/// exactly five words (`widgets/mainwindow.cpp:9295-9296`), the whole match and the dual call
/// plus word1 (a call or `...`), word2 (a call) and word3 (the report), with no word4 (a grid,
/// `OOO` or an EU VHF exchange) after them. So a frame whose second-half sender is the unresolved
/// `<...>` is not one (`...` is no word2).
pub fn dual_frame_rr73(msg: &str) -> Option<(&str, &str)> {
    let callish = |w: &str| {
        !w.is_empty()
            && w.chars()
                .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '/')
    };
    let (to, rest) = msg.trim().split_once(" RR73; ")?;
    if !callish(to) {
        return None;
    }
    let words: Vec<&str> = rest
        .split_whitespace()
        .map(|w| w.trim_start_matches('<').trim_end_matches('>'))
        .collect();
    let [word1, word2, word3, tail @ ..] = words.as_slice() else {
        return None;
    };
    let report = |w: &str| {
        !w.is_empty()
            && w.chars()
                .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '-' || c == '+')
    };
    let word4 = |w: &str| {
        let b = w.as_bytes();
        let grid4 = b.len() == 4
            && (b'A'..=b'R').contains(&b[0])
            && (b'A'..=b'R').contains(&b[1])
            && b[2].is_ascii_digit()
            && b[3].is_ascii_digit()
            && w != "RR73";
        let eu_vhf = b.len() == 6 && b[0] == b'5' && b.iter().all(u8::is_ascii_digit);
        w == "OOO" || grid4 || eu_vhf
    };
    ((callish(word1) || *word1 == "...")
        && callish(word2)
        && report(word3)
        && !tail.first().is_some_and(|w| word4(w)))
    .then_some((to, *word2))
}

/// A valid WSJT-X directed-CQ token: 1–4 letters ("DX", "NA", "POTA", "TEST")
/// or exactly 3 digits (a kHz QSY like "CQ 040 …").
pub fn is_cq_dir(s: &str) -> bool {
    (!s.is_empty() && s.len() <= 4 && s.chars().all(|c| c.is_ascii_alphabetic()))
        || (s.len() == 3 && s.chars().all(|c| c.is_ascii_digit()))
}

/// True if `call` carries a slash at all — a portable/compound form (W9XYZ/P,
/// KH8/W1AW, PJ4/K1ABC, KH1/KH7Z). Brackets are ignored. Requires at least one
/// '/'-segment to be callsign-shaped, so ham free-text slashes ("5/9", "S/N",
/// "W/L", "2X/3") are NOT mistaken for compound calls.
///
/// **This says nothing about how the call packs.** `/P` and `/R` are compound AND
/// 77-bit standard (see [`is_std_call`]); `KH8/W1AW` is compound and nonstandard.
/// Deciding on-air message forms with this predicate is the F4CYH/P bug: it routed
/// every portable station down i3=4, which carries neither a grid nor a report.
/// Its jobs are receive-side (recognising a call token while parsing) and hash-table
/// seeding — never choosing what we transmit.
/// A callsign the 77-bit protocol cannot put in its standard 28-bit field, so it travels
/// hashed in an i3=4 message: compound calls (`EA1/PE5X`, `KD9TAW/QRP`) AND non-conforming
/// shapes (`II7MGBR`, `EN3SUKR`, `YW18FIFA` — special-event calls whose suffix is longer than
/// the standard three letters).
///
/// Deliberately built from the two predicates that already exist rather than a new pattern:
/// it must LOOK like a callsign ([`is_callsign`], which also rejects a bracketed hash token
/// like `<...>` and anything punctuated) and must NOT be a standard one ([`is_std_call`]).
/// Nonstandard is not a shape of its own — it is the complement of the standard field, which
/// is precisely how the protocol defines it.
pub fn is_nonstandard_call(call: &str) -> bool {
    let c = call.trim();
    is_callsign(c) && !is_std_call(c)
}

pub fn is_compound(call: &str) -> bool {
    let c = call.trim().trim_start_matches('<').trim_end_matches('>');
    c.contains('/') && c.split('/').any(is_callsign)
}

/// True when `call` fits the 77-bit protocol's **standard 28-bit callsign field** —
/// WSJT-X's `MainWindow::stdCall()` (`widgets/mainwindow.cpp:6627`, transcribed from
/// upstream master). Its regex is not reproduced here — WSJT-X is GPL-3.0-only and this
/// tree's NOTICE states that none of its Qt/GUI code is included. Described instead: an
/// optional-whitespace-delimited, case-insensitive match of a one-or-two-character prefix
/// group, then a digit followed by up to three letters, then an OPTIONAL `/R` or `/P`.
/// The exact pattern is pinned by sha256 in `tests/fixtures/wsjtx-callsign-oracle.json`,
/// and this predicate is checked against upstream's real behaviour by
/// `tests/wsjtx_predicate_differential.rs` — measurement, not transcription.
///
/// **`/P` and `/R` are standard**, and that is the whole point of this predicate.
/// They are the only two suffixes the protocol carries NATIVELY: Type 1
/// (`c28 r1 c28 r1 R1 g15`) and Type 2 (`c28 p1 c28 p1 R1 g15`) each spend one bit
/// on the suffix and still carry BOTH a grid and a numeric report. `pack77_1`
/// selects them with `if (i1psuffix.ge.4 .or. i2psuffix.ge.4) i3=2`. Upstream's
/// `genCQMsg`/`genStdMsgs` branch on exactly this test, so F4CYH/P sends
/// `CQ F4CYH/P JN18` and `W9XYZ F4CYH/P +03` in the clear.
///
/// Everything else with a `/` (`PJ4/K1ABC`, `KD9TAW/QRP`, `KD9TAW/3`) and every
/// non-conforming shape (`YW18FIFA`) is nonstandard and must be HASHED. Widening
/// this predicate is not a kindness: `chkcall` accepts `PJ4/K1ABC` and hands
/// `pack77_1` the base `K1ABC`, which packs with the prefix silently discarded — the
/// partner then copies a well-formed message naming a *different* station.
///
/// Brackets are not stripped: a hashed token (`<W9XYZ>`) is not a c28 call.
pub fn is_std_call(call: &str) -> bool {
    let c = call.trim().to_ascii_uppercase();
    // The optional `/R` / `/P` suffix rides its own bit, so strip it before shape-testing.
    let body = c
        .strip_suffix("/P")
        .or_else(|| c.strip_suffix("/R"))
        .unwrap_or(&c)
        .as_bytes();
    let al = |c: u8| c.is_ascii_uppercase();
    let di = |c: u8| c.is_ascii_digit();
    // Part 1 is 0..=2 chars, part 2 is `[0-9][A-Z]{0,3}` — try each split (the regex
    // engine's backtracking: "9A1A" only matches with a 2-char part 1).
    (0..=2).any(|k| {
        if k > body.len() {
            return false;
        }
        let (p1, p2) = body.split_at(k);
        let part1 = match p1 {
            [] => true,
            [a] => al(*a),
            [a, b] => (al(*a) && al(*b)) || (al(*a) && di(*b)) || (di(*a) && al(*b)),
            _ => false,
        };
        part1 && matches!(p2.len(), 1..=4) && di(p2[0]) && p2[1..].iter().all(|c| al(*c))
    })
}

/// True when `call` is what WSJT-X calls a **77-bit nonstandard callsign** —
/// `Radio::is_77bit_nonstandard_callsign` (`Radio.cpp:147`, transcribed from upstream
/// master): it is in upstream's callsign alphabet (a 3-11 character class, pinned by sha256 in
/// the oracle fixture) and does NOT match
/// the strict standard shape (`^([A-Z][0-9]?|[0-9A-Z][A-Z])[0-9][A-Z]{0,3}$`).
///
/// **Coarser than [`is_std_call`], deliberately.** This one has no `/R`//`P`
/// exemption, so `F4CYH/P` is nonstandard *here* while being standard *there*.
/// Upstream keeps the two apart and gives them different jobs: `stdCall` chooses the
/// message forms, this one feeds only `elide_tx1_not_allowed()` (the Tx1 elision
/// guard in [`crate::qso::Station::start`]). Conflating them is what this fix undid —
/// do not merge them.
pub fn is_77bit_nonstandard_call(call: &str) -> bool {
    let c = call.trim().to_ascii_uppercase();
    let b = c.as_bytes();
    let al = |c: u8| c.is_ascii_uppercase();
    let di = |c: u8| c.is_ascii_digit();
    // callsign_alphabet_re — outside it, upstream calls the string standard (not our
    // problem to classify), so a blank or 2-char call is never "nonstandard".
    if !(3..=11).contains(&b.len()) || !b.iter().all(|&x| al(x) || di(x) || x == b'/') {
        return false;
    }
    // strict_standard_callsign_re: part 1 is `[A-Z][0-9]?` or `[0-9A-Z][A-Z]` (1–2 chars).
    let strict = [1usize, 2].iter().any(|&k| {
        if b.len() < k + 1 {
            return false;
        }
        let (p1, rest) = b.split_at(k);
        let part1 = match p1 {
            [a] => al(*a),
            [a, x] => (al(*a) && di(*x)) || ((al(*a) || di(*a)) && al(*x)),
            _ => false,
        };
        part1 && di(rest[0]) && rest.len() <= 4 && rest[1..].iter().all(|c| al(*c))
    });
    !strict
}

/// The suffix the PACKER will see on `call`: `Some(b'P')`, `Some(b'R')`, or `None`.
///
/// Transcribes `packjt77.f90:1216-1217`/`:1234-1235`, which look for the literal
/// `"/P "` / `"/R "` in the blank-padded 13-char word and require the `/` to sit at
/// **position 4 or later** (`index(...).ge.4`) — i.e. at least three characters of base
/// call ahead of it. A shorter form (`W1/P`) is not a suffix to the packer, so it must
/// not be one here either.
fn packed_suffix(call: &str) -> Option<u8> {
    let c = call.trim().to_ascii_uppercase();
    let b = c.as_bytes();
    // '/' sits at 1-based position `len-1`; `.ge.4` ⇒ len ≥ 5.
    if b.len() < 5 {
        return None;
    }
    match &b[b.len() - 2..] {
        b"/P" => Some(b'P'),
        b"/R" => Some(b'R'),
        _ => None,
    }
}

/// True when two callsigns' `/P` and `/R` suffixes **cannot share one Type 1/2 frame**.
///
/// The protocol spends one bit per callsign on the suffix, but the message TYPE — a
/// single `i3` for the whole frame — is what says what that bit MEANS, and either call
/// can force it (`packjt77.f90:1223`):
///
/// ```text
/// i3=1                                        !Type 1: Standard message, possibly with "/R"
/// if (i1psuffix.ge.4.or.i2psuffix.ge.4) i3=2  !Type 2, with "/P"
/// ```
///
/// `:1234-1235` then sets *both* suffix bits from *either* suffix (`ipa=1` for `/P` or
/// `/R` alike). So `/P`+`/P`, `/R`+`/R`, `/P`+plain and `/R`+plain all pack and
/// round-trip — but one `/P` anywhere makes the frame Type 2, and the partner's `/R`
/// comes out of the receiver as `/P`. **`F4CYH/P KD9TAW/R EN52` decodes as
/// `F4CYH/P KD9TAW/P EN52`**: a well-formed message naming a station that does not
/// exist, on every over of the QSO, and only our side logs it clean.
///
/// **No Type 1/2 frame can carry `/P` beside `/R`** — the pair is unrepresentable, not
/// merely awkward. The pair must therefore fall back to the hashed i3=4 forms, which
/// carry both calls verbatim (at the cost of the grid and the numeric report). Upstream
/// shares the hole: `genStdMsgs` (`mainwindow.cpp:6646`) builds `t0 = hisCall + " " +
/// my_callsign` whenever `stdCall()` accepts both, with no pair test anywhere.
///
/// A property of the PAIR, deliberately: neither call is wrong on its own, and
/// [`is_std_call`] must stay an exact transcription of `stdCall()`.
pub fn suffix_conflict(a: &str, b: &str) -> bool {
    matches!(
        (packed_suffix(a), packed_suffix(b)),
        (Some(x), Some(y)) if x != y
    )
}

/// True when `call` can be the plain 28-bit callsign standing **opposite a `<...>`
/// hashed token** — the only shape in which a hashed frame still carries a grid or a
/// numeric report.
///
/// `pack77_1` refuses Type 1/2 outright when a hashed token sits beside a call with
/// ANY slash in it (`packjt77.f90:1183-1184`):
///
/// ```text
/// if(w(1)(1:1).eq.'<' .and. index(w(2),'/').gt.0) return
/// if(w(2)(1:1).eq.'<' .and. index(w(1),'/').gt.0) return
/// ```
///
/// The frame then falls to i3=4 (`h12 c58 h1 r2 c1`), which has a slot for neither
/// field — the packer drops them silently. So `<PJ4/K1ABC> KD9TAW EN52` keeps the grid,
/// while `<PJ4/K1ABC> KD9TAW/P EN52` loses it, and `R-07` with it. Standard AND
/// unslashed is the exact condition, and it is **narrower than [`is_std_call`] on
/// purpose**: `/P` and `/R` are protocol-standard opposite another c28 call and are
/// refused only opposite a hash.
pub fn packs_beside_hash(call: &str) -> bool {
    let c = call.trim();
    !c.contains('/') && is_std_call(c)
}

/// Strip an i3=4 hashed wrapper, keeping everything else about the call.
///
/// ⚠️ NOT [`base_call`], and the difference matters at a log boundary: `base_call` reduces a
/// compound call to its base (`KH8/W1AW` → `W1AW`), which is right for deciding whether two
/// tokens are the same station and WRONG for a log entry, where the prefix IS the DXCC entity.
/// This removes the brackets and nothing else.
pub fn unhash_call(s: &str) -> &str {
    let t = s.trim();
    if is_valid_hashed(t) {
        hashed_inner(t).trim()
    } else {
        t
    }
}

/// The call a decoded token names in the LOG — the key a worked-before (B4), dupe or
/// previous-contacts lookup asks with: [`unhash_call`], upper-cased. `<K1ABC>` is K1ABC and
/// `<PJ4/K1ABC>` is PJ4/K1ABC, whole, never a base call: WSJT-X drops every `<`/`>` from a
/// decode before it reads a call off it (`decodedtext.cpp`, `message_.remove
/// (QRegularExpression {"[<>]"})`) and then matches that call exactly (`WorkedBefore::call_worked`,
/// `call.toUpper ()`). `None` for the unresolved `<...>` (and an empty token), which names no
/// station and must match nothing — WSJT-X's `appendWorkedB4` returns on a call with no letter
/// or digit.
///
/// Display keeps the token as sent; only the lookup goes through here.
pub fn lookup_call(token: &str) -> Option<String> {
    let c = unhash_call(token);
    (!c.is_empty() && c != "...").then(|| c.to_ascii_uppercase())
}

/// Resolve an i3=4 hashed token to the plain call it stands for — but ONLY when the plain form
/// can legally go back on the air.
///
/// `<W9XYZ>` → `W9XYZ`. TWO cases keep their brackets, and both matter:
///
/// **A COMPOUND call stays hashed.** `<KH8/W1AW>` must NOT become `KH8/W1AW`: the brackets are
/// there precisely because a compound call does not fit an ordinary 77-bit frame, so unwrapping
/// it would build a message the protocol cannot carry. This is the rule issue #84 recorded when
/// it stripped brackets at the LOG boundary and deliberately not in the sequencer, for exactly
/// this reason. The sequencer's job is to say the call the way the wire requires; the log's job
/// is to record who it was, and those are different answers to the same token.
///
/// **An UNRESOLVED hash stays as it is.** `<...>` is what a decoder prints before it has heard
/// the full call; stripping it hands the rest of the app the literal `...` as though it were a
/// callsign.
///
/// What is left is the case this exists for: a station whose call fits a standard message
/// perfectly well, sending it hashed to save bits because it is answering several callers at
/// once. There the brackets are pure encoding and must never survive into what we transmit —
/// see [`Msg::unhashed`].
pub fn resolve_hashed(s: &str) -> &str {
    let inner = unhash_call(s);
    if !std::ptr::eq(inner, s) && is_callsign(inner) && !is_compound(inner) {
        inner
    } else {
        s
    }
}

/// The inner text of an i3=4 hashed token (`<W9XYZ>` → `W9XYZ`, `<...>` → `...`).
fn hashed_inner(s: &str) -> &str {
    s.trim_start_matches('<').trim_end_matches('>')
}

/// True for a `<...>`-wrapped token whose inner text is a real call (or the unresolved
/// `...`) — a genuine i3=4 hash, not arbitrary `<bracketed>` free text.
fn is_valid_hashed(s: &str) -> bool {
    s.starts_with('<') && s.ends_with('>') && {
        let i = hashed_inner(s);
        i == "..." || is_callsign(i) || is_compound(i)
    }
}

/// True if a token reads as a real callsign for parsing a 2-call message — a plain or
/// compound call, or a valid i3=4 hashed-call token. Guards the 2-token parse forms so
/// free text (incl. slash shorthand and arbitrary `<...>`) isn't misread as a call pair.
/// Parse a Tempo id-bearing ACK frame `"<to> <de> RR73 <id>"` (e.g. "W9XYZ K2DEF RR73 A")
/// into `(to, de, chunk-id)`. The id is the store chunk-id char of the message being
/// acknowledged, so the sender confirms THAT specific message (not a FIFO guess) and a
/// resend's ACK is idempotent. Tempo-to-Tempo only — a free-text frame, not a standard
/// WSJT-X message (so it never collides with a plain `RR73` roger).
pub fn parse_ack(s: &str) -> Option<(String, String, char)> {
    let t: Vec<&str> = s.split_whitespace().collect();
    if t.len() == 4 && t[2] == "RR73" && t[3].chars().count() == 1 {
        let id = t[3].chars().next()?;
        if id.is_ascii_uppercase() && looks_like_call(t[0]) && looks_like_call(t[1]) {
            return Some((t[0].to_string(), t[1].to_string(), id));
        }
    }
    None
}

pub fn looks_like_call(s: &str) -> bool {
    is_valid_hashed(s) || is_compound(s) || is_callsign(s)
}

/// Can `s` occupy a CALLSIGN FIELD of a standard message? [`looks_like_call`], plus — when
/// `leading` — the three tokens upstream lets stand in the first field instead of a call.
///
/// `DE`/`CQ`/`QRZ` are exempt there and nowhere else, exactly as `pack77_1` has it
/// (`libtempo/vendor/wsjtx/lib/77bit/packjt77.f90:1178-1179`): a bare Tempo broadcast
/// ("DE KD9TAW 73") must keep naming its sender, because the decode row's `from` and the
/// cluster spot builder both read `Msg::sender()`. Restricting the exemption to the FIRST
/// field is what keeps the #303 shape out — that one needs a real call in front and a
/// non-call behind it ("KD9TAW DE EM73").
fn is_call_field(s: &str, leading: bool) -> bool {
    looks_like_call(s) || (leading && matches!(s, "DE" | "CQ" | "QRZ"))
}

impl Msg {
    /// The same message with any i3=4 HASHED callsign resolved to the plain call it stands for.
    ///
    /// Applied once, where decodes are parsed, so no downstream arm has to remember. Every reply
    /// in the sequencer is built as `to: de.clone()` from the message it answers, so a hashed
    /// sender used to be copied straight back out and TRANSMITTED in brackets — a station
    /// answering several callers at once sends its call hashed to save bits, and we echoed the
    /// encoding onto the air (field report 2026-08-23: `<RI1FJL> KD9TAW EN52`, twice).
    ///
    /// Matching never needed this — `base_call` already ignores brackets — so this changes what
    /// we SAY, not who we recognise. An unresolved `<...>` is deliberately left alone
    /// ([`resolve_hashed`]).
    #[must_use]
    pub fn unhashed(self) -> Msg {
        fn r(s: &str) -> String {
            resolve_hashed(s).to_string()
        }
        match self {
            Msg::Grid { to, de, grid } => Msg::Grid {
                to: r(&to),
                de: r(&de),
                grid,
            },
            Msg::Report { to, de, snr } => Msg::Report {
                to: r(&to),
                de: r(&de),
                snr,
            },
            Msg::RReport { to, de, snr } => Msg::RReport {
                to: r(&to),
                de: r(&de),
                snr,
            },
            Msg::Rr73 { to, de } => Msg::Rr73 {
                to: r(&to),
                de: r(&de),
            },
            Msg::Rrr { to, de } => Msg::Rrr {
                to: r(&to),
                de: r(&de),
            },
            Msg::Bye73 { to, de } => Msg::Bye73 {
                to: r(&to),
                de: r(&de),
            },
            Msg::FieldDay {
                to,
                de,
                roger,
                class,
                section,
            } => Msg::FieldDay {
                to: r(&to),
                de: r(&de),
                roger,
                class,
                section,
            },
            // Cq carries no `to`, and Other is raw text shown verbatim — both unchanged.
            other => other,
        }
    }

    /// Render to the on-air text form.
    pub fn to_text(&self) -> String {
        match self {
            // An empty grid = the i3=4 compound form (a compound call carries no grid):
            // render without the trailing grid token.
            Msg::Cq { de, grid, dir } => {
                let d = if dir.is_empty() {
                    String::new()
                } else {
                    format!("{dir} ")
                };
                if grid.is_empty() {
                    format!("CQ {d}{de}")
                } else {
                    format!("CQ {d}{de} {grid}")
                }
            }
            Msg::Grid { to, de, grid } if grid.is_empty() => format!("{to} {de}"),
            Msg::Grid { to, de, grid } => format!("{to} {de} {grid}"),
            Msg::Report { to, de, snr } => format!("{to} {de} {}", fmt_report(*snr)),
            Msg::RReport { to, de, snr } => format!("{to} {de} R{}", fmt_report(*snr)),
            Msg::Rr73 { to, de } => format!("{to} {de} RR73"),
            Msg::Rrr { to, de } => format!("{to} {de} RRR"),
            Msg::Bye73 { to, de } => format!("{to} {de} 73"),
            Msg::FieldDay {
                to,
                de,
                roger,
                class,
                section,
            } => {
                if *roger {
                    format!("{to} {de} R {class} {section}")
                } else {
                    format!("{to} {de} {class} {section}")
                }
            }
            Msg::Other(s) => s.clone(),
        }
    }

    /// Parse decoded text into a standard form (falls back to [`Msg::Other`]).
    pub fn parse(s: &str) -> Msg {
        let t: Vec<&str> = s.split_whitespace().collect();
        if t.len() >= 3 && t[0] == "CQ" {
            // "CQ <call> <grid>" or directed "CQ DX/NA/POTA/TEST/nnn <call> <grid>"
            // — the modifier is PRESERVED (WSJT-X re-emits it; we used to eat it).
            let de = t[t.len() - 2].to_string();
            let grid = t[t.len() - 1].to_string();
            if is_grid(&grid) {
                let dir = if t.len() == 4 && is_cq_dir(t[1]) {
                    t[1].to_string()
                } else {
                    String::new()
                };
                return Msg::Cq { de, grid, dir };
            }
        }
        // Grid-less DIRECTED CQ: "CQ DX <call>" (3 tokens — WSJT-X emits this
        // for compound senders and some band plans). Without this branch the
        // form fell to free text and the station was invisible to the
        // sequencer. The token must validate AND the third must be a real call
        // so "5/9 NJ2X"-style free text never misreads.
        if t.len() == 3
            && t[0] == "CQ"
            && is_cq_dir(t[1])
            && (is_callsign(t[2]) || is_compound(t[2]))
        {
            return Msg::Cq {
                de: t[2].to_string(),
                grid: String::new(),
                dir: t[1].to_string(),
            };
        }
        // i3=4 NONSTANDARD CQ: "CQ <call>" with NO grid, because the i3=4 message cannot
        // carry one. Two shapes reach it, and only one of them used to be accepted here.
        //
        // ⚠️ COMPOUND IS NOT THE WHOLE OF NONSTANDARD, and that gap is the bug (operator
        // report 2026-08-21, v1.7.5, with screenshots): `CQ II7MGBR` and `CQ EN3SUKR` got no
        // CQ chip and could not be double-clicked to work them, while `CQ IU7VOL JN81` right
        // above them worked fine. Neither special-event call contains a `/`, so `is_compound`
        // said no and the message fell to free text — invisible to the sequencer, which is
        // why double-click did nothing. The roster's Work button still started a QSO, because
        // that path never asked whether it was a CQ, and the split between the two is exactly
        // what the report describes.
        //
        // `is_std_call`'s own doc already names this class: "every non-conforming shape
        // (`YW18FIFA`) is nonstandard and must be HASHED". II7MGBR is YW18FIFA — a four-letter
        // suffix where the standard field allows three. So the test is the protocol's own:
        // it LOOKS like a callsign and is NOT a standard one, therefore it can only have
        // arrived as i3=4, therefore a bare "CQ" in front of it is a CQ.
        //
        // "CQ <...>" is still rejected because a bracketed or punctuated token is not a callsign
        // to `is_callsign`. A standard call is the next arm's (#512). A word of four characters
        // or fewer is free text, as `pack77_4` has it (`packjt77.f90:1422`): "CQ RR73" is no CQ.
        if t.len() == 2 && t[0] == "CQ" && t[1].len() > 4 && is_nonstandard_call(t[1]) {
            return Msg::Cq {
                de: t[1].to_string(),
                grid: String::new(),
                dir: String::new(),
            };
        }
        // Two-call message with no payload: "<to> <de>" — an i3=4 call (no grid), e.g. a
        // compound/hashed station answering. A grid-less Grid = "calling <to>". REQUIRE
        // both tokens to read as real calls, at least one to be hashed/compound, and NOT
        // both hashed (i3=4 hashes exactly one call) — so free text (incl. slash shorthand
        // like "5/9 NJ2X" and arbitrary "<x> <y>") is never misread as a call pair.
        if t.len() == 2
            && looks_like_call(t[0])
            && looks_like_call(t[1])
            && (is_valid_hashed(t[0])
                || is_valid_hashed(t[1])
                || is_compound(t[0])
                || is_compound(t[1]))
            && !(is_valid_hashed(t[0]) && is_valid_hashed(t[1]))
        {
            return Msg::Grid {
                to: t[0].to_string(),
                de: t[1].to_string(),
                grid: String::new(),
            };
        }
        // #512 — A GRID-LESS CQ OR CALL BETWEEN STANDARD CALLS IS A STANDARD MESSAGE. The arms
        // above used to assume that a standard call would have carried its grid; WSJT-X 3.0.2
        // says otherwise. `pack77_1` packs "CQ W1AW" and "W9XYZ K1ABC" as ordinary Type 1 frames
        // with a blank grid (`packjt77.f90:1225-1236`, `:1296-1302`) and `unpack77` prints the
        // two words back (`:569-570`); "CQ W1AW/P" goes as a Type 4 CQ (`pack77_4`, `:1422`).
        // WSJT-X's decode window calls them standard by PACKING THE DECODED TEXT AGAIN
        // (`stdmsg.f90:27-31`, from `DecodedText`, decodedtext.cpp:83-87), not by the received
        // i3, so the same test on the text is the faithful one here: each word is judged by
        // `chkcall`, the routine `pack77_1` asks, and the second word of a pair may carry no `/`
        // (`:1235`). The directed "CQ DX W1AW" is the three-word arm further up.
        if t.len() == 2 && t[0] == "CQ" && chkcall_ok(t[1]) {
            return Msg::Cq {
                de: t[1].to_string(),
                grid: String::new(),
                dir: String::new(),
            };
        }
        // `QRZ W1AW` and `DE W1AW` too: `pack77_1` exempts `DE` and `QRZ` from `chkcall` in the
        // first word (`:1228-1229`), as the three-word `QRZ W1AW FN42` already reads here. They
        // read as a call from W1AW to `QRZ` or `DE`, the way `deCallAndGrid` takes the second word
        // for the caller (decodedtext.cpp 212-224).
        if t.len() == 2
            && (chkcall_ok(t[0]) || matches!(t[0], "DE" | "QRZ"))
            && chkcall_ok(t[1])
            && !t[1].contains('/')
        {
            return Msg::Grid {
                to: t[0].to_string(),
                de: t[1].to_string(),
                grid: String::new(),
            };
        }
        // ⛔ BOTH CALLSIGN FIELDS, OR IT IS NOT A STANDARD MESSAGE (#303). The arms below
        // validate the PAYLOAD token and used to take whatever the first two words were, so
        // free text ending in a report/grid/signoff was typed as a message addressed to
        // whoever the first word named: "KR4FQG AGN 73" became a 73 to KR4FQG from a station
        // called "AGN". `directed_to_me` then bypassed the Rx-Frequency pane's ±50 Hz window
        // (a JS8 directed frame leads with the destination callsign and rides the FT8
        // waveform, so our FT8 decoder produces exactly this shape), and — the part that is
        // not a display bug — the auto-sequencer does not re-check the sender either, so
        // "KD9TAW DE EM73" left CallingCq and queued "<DE> KD9TAW -12" for the air.
        //
        // Upstream refuses the same way at the same two words: `pack77_1`
        // (libtempo/vendor/wsjtx/lib/77bit/packjt77.f90:1175-1182) `chkcall`s w(1) and w(2)
        // and returns unless both pass, exempting DE/CQ/QRZ in the first slot and a hashed
        // `<...>` in either. `chkcall.f90:3-4` IS this predicate. WSJT-X never meets the bug
        // because it never re-parses text — the 77-bit frame carries its own TYPE, and free
        // text (i3=0) is a distinct type addressed to nobody.
        if t.len() == 3 && is_call_field(t[0], true) && is_call_field(t[1], false) {
            let to = t[0].to_string();
            let de = t[1].to_string();
            let p = t[2];
            match p {
                "RR73" => return Msg::Rr73 { to, de },
                "RRR" => return Msg::Rrr { to, de },
                "73" => return Msg::Bye73 { to, de },
                _ => {}
            }
            if let Some(rest) = p.strip_prefix('R') {
                // Only a value in the report range is an R-report; "R73" (n=73) is
                // NOT a report — fall through so it routes as free text, not a
                // phantom +73 dB RST.
                if let Ok(n) = rest.parse::<i32>() {
                    if is_report(n) {
                        return Msg::RReport { to, de, snr: n };
                    }
                }
            }
            if let Ok(n) = p.parse::<i32>() {
                if is_report(n) {
                    return Msg::Report { to, de, snr: n };
                }
            }
            if is_grid(p) {
                return Msg::Grid {
                    to,
                    de,
                    grid: p.to_string(),
                };
            }
        }
        // ARRL Field Day exchange: "<to> <de> [R] <class> <section>".
        // Same two-callsign gate as the three-token arm above, and upstream's Field Day
        // packer (packjt77.f90:983-986) has no first-slot exemption at all — a Field Day
        // exchange is always call-to-call — so neither does this.
        if (t.len() == 4 || t.len() == 5)
            && is_call_field(t[0], false)
            && is_call_field(t[1], false)
        {
            let class_idx = if t.len() == 5 && t[2] == "R" {
                Some(3)
            } else if t.len() == 4 {
                Some(2)
            } else {
                None
            };
            if let Some(ci) = class_idx {
                let class = t[ci];
                let section = t.get(ci + 1).copied().unwrap_or("");
                if is_fd_class(class) && is_section(section) {
                    return Msg::FieldDay {
                        to: t[0].to_string(),
                        de: t[1].to_string(),
                        roger: t.len() == 5,
                        class: class.to_string(),
                        section: section.to_string(),
                    };
                }
            }
        }
        Msg::Other(s.split_whitespace().collect::<Vec<_>>().join(" "))
    }

    /// True for the payloads that END a QSO — `RR73` and `73`. Token-positional by
    /// construction (it rides the parse, never a substring scan), so a `DM73` grid or
    /// a callsign containing 73 never classifies. `RRR` is excluded on purpose: it
    /// rogers the report but promises a 73 still to come, so the frequency isn't
    /// freeing yet. Drives the Band Activity CQ+73 filter chip.
    ///
    /// ⚠️ THE OLD HONEST LIMIT IS GONE, and its loss was chosen (operator, #303). The
    /// three-token arm used to match on the FINAL token alone, so free-text signoffs like
    /// "HPE CUAGN 73" counted — right for "the frequency is freeing", wrong for "an
    /// identified station signed". The arm now requires both callsign fields to be
    /// callsigns, because the same missing check let free text be typed as a message
    /// ADDRESSED to the reader and reach the auto-sequencer. Those free-text signoffs
    /// therefore stop lighting the CQ+73 chip; a signoff between two real callsigns, which
    /// is what the chip is for, is unaffected.
    pub fn is_signoff(&self) -> bool {
        matches!(self, Msg::Rr73 { .. } | Msg::Bye73 { .. })
    }

    /// The callsign this message is directed to, if any.
    pub fn addressee(&self) -> Option<&str> {
        match self {
            Msg::Grid { to, .. }
            | Msg::Report { to, .. }
            | Msg::RReport { to, .. }
            | Msg::Rr73 { to, .. }
            | Msg::Rrr { to, .. }
            | Msg::Bye73 { to, .. }
            | Msg::FieldDay { to, .. } => Some(to),
            _ => None,
        }
    }

    /// The callsign that sent this message, if identifiable.
    pub fn sender(&self) -> Option<&str> {
        match self {
            Msg::Cq { de, .. }
            | Msg::Grid { de, .. }
            | Msg::Report { de, .. }
            | Msg::RReport { de, .. }
            | Msg::Rr73 { de, .. }
            | Msg::Rrr { de, .. }
            | Msg::Bye73 { de, .. }
            | Msg::FieldDay { de, .. } => Some(de),
            _ => None,
        }
    }

    /// This message as the same over sent by `now` where it was made by `was`, the change WSJT-X's
    /// `genStdMsgs` makes to its Tx messages when My Call changes: the sender a standard message
    /// names, and each word of free text that is `was`, become `now`, hashed where they were
    /// hashed. Anything else is left exactly as it is, and so is free text when only one of the
    /// two calls is standard: a standard frame cannot carry the other, so it is not made one.
    pub fn signed_by(mut self, was: &str, now: &str) -> Msg {
        let was = unhash_call(was).trim();
        let is_was = |c: &str| !was.is_empty() && unhash_call(c).trim().eq_ignore_ascii_case(was);
        let now_as = |c: &str| {
            if c.starts_with('<') {
                format!("<{now}>")
            } else {
                now.to_string()
            }
        };
        match &mut self {
            Msg::Cq { de, .. }
            | Msg::Grid { de, .. }
            | Msg::Report { de, .. }
            | Msg::RReport { de, .. }
            | Msg::Rr73 { de, .. }
            | Msg::Rrr { de, .. }
            | Msg::Bye73 { de, .. }
            | Msg::FieldDay { de, .. } => {
                if is_was(de) {
                    *de = now_as(de);
                }
            }
            Msg::Other(text) => {
                if is_std_call(was) == is_std_call(now) && text.split_whitespace().any(&is_was) {
                    *text = text
                        .split_whitespace()
                        .map(|w| if is_was(w) { now_as(w) } else { w.to_string() })
                        .collect::<Vec<_>>()
                        .join(" ");
                }
            }
        }
        self
    }
}

/// True for an ARRL Field Day class like `3A`, `12A`, `1B`, `3H` (1–2 digits + letter).
fn is_fd_class(s: &str) -> bool {
    let b = s.as_bytes();
    let n = b.len();
    (2..=3).contains(&n)
        && b[..n - 1].iter().all(|c| c.is_ascii_digit())
        && b[n - 1].is_ascii_uppercase()
}

/// True for an ARRL/RAC section abbreviation (2–5 uppercase letters, e.g. WI, ENY, STX).
fn is_section(s: &str) -> bool {
    (2..=5).contains(&s.len()) && s.bytes().all(|c| c.is_ascii_uppercase())
}

/// True for a 4-character Maidenhead grid like `EN37`.
fn is_grid(s: &str) -> bool {
    let b = s.as_bytes();
    s.len() == 4
        && b[0].is_ascii_uppercase()
        && b[1].is_ascii_uppercase()
        && b[2].is_ascii_digit()
        && b[3].is_ascii_digit()
}

/// True if `s` is a grid usable in a standard (FT8/FT4) message: a 4-char field
/// (`AA00`), optionally with a 6-char subsquare (`AA00aa`). Used to GATE keying —
/// WSJT-X won't build a CQ/Tx1 without a valid grid, so neither will we (an empty
/// or malformed grid would otherwise emit a grid-less call on the air).
pub fn is_valid_grid(s: &str) -> bool {
    let s = s.trim();
    let b = s.as_bytes();
    // Field letters are case-INSENSITIVE: the FT8 packer treats "en52" and "EN52"
    // identically (byte-identical tones), and operators type either — so validating
    // (and gating TX on) only uppercase would wrongly block a perfectly legal grid.
    let four = s.len() >= 4
        && b[0].is_ascii_alphabetic()
        && b[1].is_ascii_alphabetic()
        && b[2].is_ascii_digit()
        && b[3].is_ascii_digit();
    match s.len() {
        4 => four,
        6 => four && b[4].is_ascii_alphabetic() && b[5].is_ascii_alphabetic(),
        _ => false,
    }
}

/// True if `s` is plausibly a real amateur callsign (3–10 chars, has a letter AND
/// a digit, only alphanumerics + `/`). Mirrors the cluster/PSKReporter feed gate;
/// used to refuse keying a standard message with no/blank callsign.
pub fn is_callsign(s: &str) -> bool {
    let c = s.trim();
    let len = c.chars().count();
    (3..=10).contains(&len)
        && c.chars().any(|ch| ch.is_ascii_digit())
        && c.chars().any(|ch| ch.is_ascii_alphabetic())
        && c.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '/')
}

#[cfg(test)]
mod fidelity_tests {
    use super::*;

    /// OPERATOR REPORT 2026-08-21 (v1.7.5, screenshots): "with special calls it doesn't
    /// recognize them as CQ calls. Hence the double click does not work." `CQ II7MGBR` and
    /// `CQ EN3SUKR` printed with no CQ chip and could not be double-clicked to work them,
    /// while `CQ IU7VOL JN81` on the line above behaved normally. The roster's Work button
    /// still started a QSO — that path never asks whether it is a CQ — and the difference
    /// between the two is the whole report.
    #[test]
    fn a_gridless_cq_from_a_special_event_call_is_a_cq() {
        // THE REPORT. Neither has a slash, so the old `is_compound` test said no.
        for msg in ["CQ II7MGBR", "CQ EN3SUKR"] {
            match Msg::parse(msg) {
                Msg::Cq { de, grid, dir } => {
                    assert_eq!(grid, "", "i3=4 carries no grid");
                    assert_eq!(dir, "");
                    assert!(!de.is_empty(), "{msg} must name its sender");
                }
                other => panic!("{msg} must parse as a CQ, got {other:?}"),
            }
        }
        // The compound form that already worked must keep working.
        assert!(matches!(Msg::parse("CQ EA1/PE5X"), Msg::Cq { .. }));
    }

    /// The guard rails the narrow rule used to provide by being narrow. They are now held by
    /// construction — a standard call is excluded because it IS standard — so they are worth
    /// asserting directly rather than trusting the shape of the predicate.
    #[test]
    fn a_gridless_cq_still_refuses_what_it_always_refused() {
        // (A grid-less STANDARD call used to be refused here too. It is a CQ — #512, below.)
        // A hashed placeholder is not a callsign and never names a station.
        assert!(!matches!(Msg::parse("CQ <...>"), Msg::Cq { .. }));
        // Not a callsign at all.
        assert!(!matches!(Msg::parse("CQ ..."), Msg::Cq { .. }));
        assert!(!matches!(Msg::parse("CQ ?"), Msg::Cq { .. }));
    }

    /// #512: WSJT-X 3.0.2 packs a CQ or a call between two standard calls with NO grid as an
    /// ordinary Type 1 message — `pack77_1` (`lib/77bit/packjt77.f90:1225-1236`, `:1296-1302`)
    /// writes `i3=1` with `igrid4=MAXGRID4+1`, and `unpack77` (`:569-570`) prints it back as the
    /// two words. A directed CQ folds its token into the first word first (`split77`, `:954-962`;
    /// `pack28` takes 1-4 letters or three digits, `:749-773`). A slashed CQer goes as a Type 4 CQ
    /// (`pack77_4`, `:1422-1426`). WSJT-X calls all of these standard (`stdmsg.f90:30-31` re-packs
    /// the decoded text) and a double-click works them. Nexus read the plain ones as free text.
    #[test]
    fn a_gridless_cq_or_call_between_standard_calls_is_a_standard_message() {
        for (text, de, dir) in [
            ("CQ W1AW", "W1AW", ""),
            ("CQ KD9TAW", "KD9TAW", ""),
            ("CQ K1ABC/P", "K1ABC/P", ""),
            ("CQ K1ABC/R", "K1ABC/R", ""),
            ("CQ DX K1ABC", "K1ABC", "DX"),
            ("CQ NA K1ABC", "K1ABC", "NA"),
            ("CQ POTA K1ABC", "K1ABC", "POTA"),
            ("CQ TEST K1ABC", "K1ABC", "TEST"),
            ("CQ 040 K1ABC", "K1ABC", "040"),
        ] {
            let want = Msg::Cq {
                de: de.into(),
                grid: String::new(),
                dir: dir.into(),
            };
            assert_eq!(Msg::parse(text), want, "{text}");
            assert_eq!(want.to_text(), text, "{text} renders back verbatim");
        }
        for (text, to, de) in [
            ("W9XYZ K1ABC", "W9XYZ", "K1ABC"),
            ("KD9TAW W1AW", "KD9TAW", "W1AW"),
            ("K1ABC/R W9XYZ", "K1ABC/R", "W9XYZ"),
            ("A79AA K2DEF", "A79AA", "K2DEF"),
        ] {
            let want = Msg::Grid {
                to: to.into(),
                de: de.into(),
                grid: String::new(),
            };
            assert_eq!(Msg::parse(text), want, "{text}");
            assert_eq!(want.to_text(), text, "{text} renders back verbatim");
        }
    }

    /// The other side of #512: a line that `pack77` would NOT take for a CQ or a call pair stays
    /// free text. Each word is judged by `chkcall` (`lib/chkcall.f90`), the routine `pack77_1`
    /// asks, so a word with no digit in place, a digit-led prefix with no letter behind it, a
    /// `Q` prefix, a report or a signoff is not a callsign here either.
    #[test]
    fn free_text_that_is_not_two_callsigns_stays_free_text() {
        for text in [
            "TNX K1ABC",
            "HELLO W9XYZ",
            "73 K1ABC",
            "W1AW 5NN",
            "RR73 W1AW",
            "5/9 NJ2X",
            "Q1ABC W1AW",
            "CQ 1AB",
            "CQ QRP",
            "CQ RR73",
            "CQ CQ",
            "CQ <...>",
        ] {
            assert_eq!(Msg::parse(text), Msg::Other(text.into()), "{text}");
        }
    }

    /// `QRZ W1AW` and `DE W1AW` are standard messages, as WSJT-X 3.0.2 packs them: `pack77` sends
    /// a line that starts with `CQ `, `DE ` or `QRZ ` to `pack77_06` and then `pack77_1`
    /// (`lib/77bit/packjt77.f90:210`, `:240-244`), which exempts `DE` and `QRZ` from `chkcall` in
    /// the first word (`:1228-1229`) and packs the two words as Type 1 with no grid (`:1235-1236`,
    /// `:1298-1302`); `unpack77` prints them back (`:569-570`). They read as a call from `W1AW`
    /// with nothing in the grid, the way the three-word `QRZ W1AW FN42` already did. Still free
    /// text: a second word `chkcall` refuses, one with a `/` (`:1235`), and `DE` or `QRZ` anywhere
    /// but first.
    #[test]
    fn qrz_or_de_and_a_call_is_a_standard_message() {
        for (text, to) in [("QRZ W1AW", "QRZ"), ("DE W1AW", "DE"), ("DE KD9TAW", "DE")] {
            let want = Msg::Grid {
                to: to.into(),
                de: text.split(' ').nth(1).unwrap().into(),
                grid: String::new(),
            };
            assert_eq!(Msg::parse(text), want, "{text}");
            assert_eq!(want.to_text(), text, "{text} renders back verbatim");
            assert_eq!(Msg::parse(text).sender(), text.split(' ').nth(1), "{text}");
        }
        for text in [
            "DE TNX",
            "QRZ 73",
            "DE QRZ",
            "QRZ DE",
            "DE W1AW/P",
            "QRZ W1AW/P",
            "W1AW DE",
            "W1AW QRZ",
        ] {
            assert_eq!(Msg::parse(text), Msg::Other(text.into()), "{text}");
        }
    }

    /// The predicate on its own, because it is the thing that decides and it is easier to see
    /// wrong here than through a parse.
    #[test]
    fn nonstandard_is_the_complement_of_the_standard_field() {
        // Non-conforming shapes — a suffix longer than the standard three letters.
        assert!(is_nonstandard_call("II7MGBR"));
        assert!(is_nonstandard_call("EN3SUKR"));
        assert!(is_nonstandard_call("YW18FIFA")); // the example is_std_call's own doc names
                                                  // Compound, which was already handled and must not regress.
        assert!(is_nonstandard_call("EA1/PE5X"));
        assert!(is_nonstandard_call("KD9TAW/QRP"));
        // Standard calls are NOT nonstandard — including the two suffixes that ride their own
        // bit and are therefore standard by protocol, not by shape.
        assert!(!is_nonstandard_call("W1AW"));
        assert!(!is_nonstandard_call("KD9TAW"));
        assert!(!is_nonstandard_call("F4CYH/P"));
        assert!(!is_nonstandard_call("F4CYH/R"));
        // Not callsigns at all.
        assert!(!is_nonstandard_call("<...>"));
        assert!(!is_nonstandard_call("599"));
        assert!(!is_nonstandard_call(""));
    }

    #[test]
    fn valid_grid_accepts_4_and_6_char_rejects_blank_and_malformed() {
        assert!(is_valid_grid("EN52"));
        assert!(
            is_valid_grid("en52"),
            "lowercase field letters are valid (encoder is case-insensitive)"
        );
        assert!(is_valid_grid("En52"));
        assert!(is_valid_grid("EN52aa")); // 6-char subsquare
        assert!(is_valid_grid(" EN52 ")); // trimmed
        assert!(!is_valid_grid(""), "blank grid (the bug) is rejected");
        assert!(!is_valid_grid("EN5")); // too short
        assert!(!is_valid_grid("E152")); // 2nd char must be a letter
        assert!(!is_valid_grid("ENXX")); // 3rd/4th must be digits
        assert!(!is_valid_grid("EN52a")); // 5-char is not a valid form
        assert!(!is_valid_grid("EN5212")); // subsquare must be letters
    }

    #[test]
    fn callsign_validation_matches_the_feed_gate() {
        assert!(is_callsign("W9XYZ"));
        assert!(is_callsign("KD9TAW"));
        assert!(is_callsign("W9XYZ/P"));
        assert!(!is_callsign(""), "blank call is rejected");
        assert!(!is_callsign("XYZ"), "no digit");
        assert!(!is_callsign("12345"), "no letter");
        assert!(!is_callsign("AB"), "too short");
    }

    #[test]
    fn compound_and_hashed_call_matching() {
        // base_call strips i3=4 <...> brackets so a hashed call matches its plain form.
        assert_eq!(base_call("<W9XYZ>"), "W9XYZ");
        assert!(same_call("<W9XYZ>", "W9XYZ"));
        assert!(same_call("<W9XYZ>", "w9xyz"));
        assert_eq!(
            base_call("<...>"),
            "...",
            "an unresolved hash matches nothing real"
        );
        // Compound detection (slash forms, with or without brackets).
        assert!(is_compound("PJ4/K1ABC"));
        assert!(is_compound("KH1/KH7Z"));
        assert!(is_compound("W9XYZ/P"));
        assert!(is_compound("<W9XYZ/P>"));
        assert!(!is_compound("W9XYZ"));
        assert!(!is_compound("<W9XYZ>"));
    }

    #[test]
    fn std_call_accepts_the_p_and_r_suffixes_wsjtx_carries_natively() {
        // WSJT-X `MainWindow::stdCall()` — the predicate `genCQMsg`/`genStdMsgs` branch
        // on. `/P` and `/R` are IN, and that is the whole fix: they ride a dedicated
        // suffix bit in Type 1/2 and keep both a grid and a numeric report.
        assert!(is_std_call("F4CYH/P"), "the reported station");
        assert!(is_std_call("KD9TAW/R"));
        assert!(
            is_std_call("f4cyh/p"),
            "case-insensitive, like the Qt regex"
        );
        assert!(is_std_call(" W9XYZ "), "leading/trailing space is allowed");
        // Ordinary calls, including the shapes that need part-1 backtracking.
        for c in ["W9XYZ", "KD9TAW", "W1AW", "9A1A", "2E0ABC", "K1A", "PA0X"] {
            assert!(is_std_call(c), "{c} is a standard call");
        }
        // Everything else with a slash is NONSTANDARD — widening past /R and /P is the
        // hazard: `pack77_1` discards the affix silently and names another station.
        for c in [
            "PJ4/K1ABC",
            "KH1/KH7Z",
            "KD9TAW/QRP",
            "KD9TAW/3",
            "W9XYZ/MM",
        ] {
            assert!(!is_std_call(c), "{c} must be hashed, not sent bare");
        }
        // Non-conforming shapes are nonstandard too, slash or no slash.
        for c in ["YW18FIFA", "3DA0ABC", "", "AB", "<W9XYZ>", "<...>"] {
            assert!(!is_std_call(c), "{c} is not a 28-bit callsign field");
        }
    }

    #[test]
    fn the_77bit_nonstandard_predicate_is_coarser_and_stays_separate() {
        // `Radio::is_77bit_nonstandard_callsign` — deliberately NOT the same test.
        // It has no `/R`//`P` exemption, so `/P` is nonstandard here while standard in
        // `is_std_call`. Upstream keeps them apart (message forms vs the Tx1-elision
        // guard); merging them re-creates the bug in one direction or the other.
        assert!(is_77bit_nonstandard_call("F4CYH/P"));
        assert!(
            is_std_call("F4CYH/P"),
            "…and standard THERE — both, on purpose"
        );
        assert!(is_77bit_nonstandard_call("KD9TAW/R"));
        assert!(is_77bit_nonstandard_call("PJ4/K1ABC"));
        assert!(is_77bit_nonstandard_call("YW18FIFA"));
        assert!(is_77bit_nonstandard_call("KD9TAW/QRP"));
        for c in ["W9XYZ", "KD9TAW", "W1AW", "2E0ABC", "9A1A"] {
            assert!(!is_77bit_nonstandard_call(c), "{c} is strictly standard");
        }
        // Outside the callsign alphabet upstream returns false — not our classification.
        assert!(!is_77bit_nonstandard_call(""));
        assert!(!is_77bit_nonstandard_call("AB"));
    }

    #[test]
    fn suffix_conflict_is_a_property_of_the_pair_not_of_either_call() {
        // One `i3` per frame says what BOTH suffix bits mean, so `/P` beside `/R` has no
        // Type 1/2 encoding at all — the `/R` station's call comes back as `/P`.
        assert!(suffix_conflict("KD9TAW/R", "F4CYH/P"));
        assert!(suffix_conflict("F4CYH/P", "KD9TAW/R"), "order-free");
        assert!(suffix_conflict("kd9taw/p", "f4cyh/r"), "case-insensitive");
        // Both calls are perfectly standard on their own — which is why this could not
        // live in `is_std_call`, and why widening that predicate would not have helped.
        assert!(is_std_call("KD9TAW/R") && is_std_call("F4CYH/P"));
        // Same suffix, or only one suffix, packs and round-trips.
        for (a, b) in [
            ("KD9TAW/P", "F4CYH/P"),
            ("KD9TAW/R", "F4CYH/R"),
            ("KD9TAW/P", "W9XYZ"),
            ("KD9TAW", "F4CYH/R"),
            ("KD9TAW", "W9XYZ"),
            ("PJ4/K1ABC", "KD9TAW/P"),
        ] {
            assert!(!suffix_conflict(a, b), "{a} × {b} packs as Type 1/2");
        }
        // `index(w//' ','/P ').ge.4` — the '/' must sit at position 4 or later, so a
        // 2-character base is not a suffix to the packer and must not be one here.
        assert!(!suffix_conflict("W1/P", "F4CYH/R"));
        assert!(suffix_conflict("AB1/P", "F4CYH/R"), "'/' at position 4 is");
    }

    #[test]
    fn packs_beside_hash_is_narrower_than_std_call_by_exactly_the_slash() {
        // `packjt77.f90:1183-1184` refuses Type 1/2 when a hashed token sits beside any
        // slashed call, so only a plain c28 sender still carries a grid or a number.
        for c in ["KD9TAW", "W9XYZ", "9A1A", " W1AW "] {
            assert!(packs_beside_hash(c), "{c} carries payload opposite a hash");
        }
        for c in ["KD9TAW/P", "KD9TAW/R", "PJ4/K1ABC", "YW18FIFA", "", "AB"] {
            assert!(!packs_beside_hash(c), "{c} cannot");
        }
        // The narrowing is exactly the suffix, and it is deliberate: /P and /R are
        // standard opposite another c28 call and refused only opposite a hash.
        assert!(is_std_call("F4CYH/P") && !packs_beside_hash("F4CYH/P"));
    }

    #[test]
    fn parses_compound_cq_and_i3_4_call_forms() {
        assert_eq!(
            Msg::parse("CQ PJ4/K1ABC"),
            Msg::Cq {
                de: "PJ4/K1ABC".into(),
                grid: String::new(),
                dir: String::new()
            },
            "compound CQ has no grid"
        );
        // Two-call no-payload i3=4 forms (a hashed or compound token present).
        assert_eq!(
            Msg::parse("<PJ4/K1ABC> W9XYZ"),
            Msg::Grid {
                to: "<PJ4/K1ABC>".into(),
                de: "W9XYZ".into(),
                grid: String::new()
            }
        );
        assert_eq!(
            Msg::parse("PJ4/K1ABC <W9XYZ>"),
            Msg::Grid {
                to: "PJ4/K1ABC".into(),
                de: "<W9XYZ>".into(),
                grid: String::new()
            }
        );
        // i3=4 reply WITH a report parses via the existing 3-token path (brackets in to/de).
        assert_eq!(
            Msg::parse("<PJ4/K1ABC> W9XYZ R-10"),
            Msg::RReport {
                to: "<PJ4/K1ABC>".into(),
                de: "W9XYZ".into(),
                snr: -10
            }
        );
        // Plain free text is NOT misread as an i3=4 call pair. (A bare STANDARD pair is a Type 1
        // call with no grid, #512 — `a_gridless_cq_or_call_between_standard_calls_…` below.)
        assert!(matches!(Msg::parse("NET TONIGHT"), Msg::Other(_)));
        assert!(matches!(Msg::parse("HELLO ALL"), Msg::Other(_)));
        // Ham free-text SLASH shorthand must NOT read as a compound call pair.
        for s in ["5/9 NJ2X", "W/L 20M", "S/N 10DB", "2X/3 W1AW", "I/O TEST"] {
            assert!(
                matches!(Msg::parse(s), Msg::Other(_)),
                "{s} must be free text"
            );
        }
        // Arbitrary bracketed tokens / both-hashed are not a valid i3=4 call pair.
        assert!(matches!(Msg::parse("<X> <Y>"), Msg::Other(_)));
        assert!(matches!(Msg::parse("<...> <...>"), Msg::Other(_)));
        // "CQ <...>" stays free text. (A grid-less plain CQ is a Type 1 CQ, #512.)
        assert!(matches!(Msg::parse("CQ <...>"), Msg::Other(_)));
        assert!(matches!(Msg::parse("CQ <DX>"), Msg::Other(_)));
    }

    #[test]
    fn compound_forms_render_without_a_grid() {
        assert_eq!(
            Msg::Cq {
                de: "PJ4/K1ABC".into(),
                grid: String::new(),
                dir: String::new()
            }
            .to_text(),
            "CQ PJ4/K1ABC"
        );
        assert_eq!(
            Msg::Grid {
                to: "<PJ4/K1ABC>".into(),
                de: "W9XYZ".into(),
                grid: String::new()
            }
            .to_text(),
            "<PJ4/K1ABC> W9XYZ"
        );
    }

    #[test]
    fn base_call_strips_portable_affixes() {
        assert_eq!(base_call("W9XYZ"), "W9XYZ");
        assert_eq!(base_call("w9xyz"), "W9XYZ");
        assert_eq!(base_call("W9XYZ/P"), "W9XYZ");
        assert_eq!(base_call("W9XYZ/4"), "W9XYZ");
        assert_eq!(base_call("KD9TAW/MM"), "KD9TAW");
        // Prefix-portable: the home call (letter after the digit) is the base.
        assert_eq!(base_call("KH8/W1AW"), "W1AW");
        assert_eq!(base_call("VP2E/AA9A"), "AA9A");
    }

    #[test]
    fn same_call_matches_across_portable_and_case() {
        assert!(same_call("KD9TAW", "kd9taw/p"));
        assert!(same_call("KD9TAW/P", "KD9TAW"));
        assert!(!same_call("KD9TAW", "KD9TAX"));
    }

    #[test]
    fn signoff_is_token_positional_not_substring() {
        // The QSO-ending payloads — and ONLY those. The classifier rides the parse
        // (payload token position), never a substring scan of the text.
        assert!(Msg::parse("K2DEF W9XYZ 73").is_signoff());
        assert!(Msg::parse("K2DEF W9XYZ RR73").is_signoff());
        // RRR rogers the report but promises a 73 still to come — QSO not over.
        assert!(!Msg::parse("K2DEF W9XYZ RRR").is_signoff());
        // A grid whose text merely CONTAINS 73 is a Grid, not a signoff ("RR73" is
        // the one grid-shaped token the parser special-cases away from the grid arm).
        let g = Msg::parse("K2DEF W9XYZ DM73");
        assert!(matches!(g, Msg::Grid { ref grid, .. } if grid == "DM73"));
        assert!(!g.is_signoff());
        // 73 inside a callsign token is not a signoff either.
        assert!(!Msg::parse("CQ JA73XYZ PM95").is_signoff());
        // "R73" routes to free text (not a phantom report); its final token is R73,
        // not 73, so it is not a signoff. Four-token free text never reaches the
        // three-token Bye73 arm either.
        assert!(!Msg::parse("K2DEF W9XYZ R73").is_signoff());
        assert!(!Msg::parse("TNX FER QSO 73").is_signoff());
        // ⚠️ THIS PAIR IS INVERTED FROM WHAT IT USED TO ASSERT, and the inversion is the
        // point of #303 rather than a test bent to fit. The arm used to match on the FINAL
        // token alone, so three-token free text ending in a bare 73 WAS a signoff — the
        // "honest limit" this block pinned, and the same missing check that let
        // "KR4FQG AGN 73" be typed as a message addressed to KR4FQG and reach the
        // auto-sequencer. Requiring both callsign fields to be callsigns (upstream
        // `pack77_1`'s own rule) costs these two, and the operator took that cost
        // deliberately: a free-text 73 no longer lights the CQ+73 chip.
        assert!(!Msg::parse("HPE CUAGN 73").is_signoff());
        assert!(!Msg::parse("TNX QSO 73").is_signoff());
        // …and what the chip is actually for still works, which is why the cost is payable.
        assert!(Msg::parse("K2DEF W9XYZ 73").is_signoff());
    }

    /// #303 — A STANDARD MESSAGE NEEDS TWO CALLSIGNS, NOT JUST A PAYLOAD TOKEN.
    ///
    /// The three-token arm validated only the LAST token. So free text whose first word
    /// happened to be the reader's own callsign and whose last word was a report, a grid or
    /// a signoff was typed as a structured message ADDRESSED TO THEM — with a sender that is
    /// not a callsign at all. A JS8 directed frame leads with the destination callsign and
    /// rides the FT8 waveform, so the FT8 decoder recovers exactly that shape (KR4FQG's
    /// report: JS8 traffic in the FT8 Rx Frequency box, "even though it was a different
    /// freq" — `directed_to_me` bypasses the pane's ±50 Hz window).
    ///
    /// It is not a display bug. `Msg::parse` feeds the FT auto-sequencer (`qso.rs`), which
    /// does not re-check the sender either: while calling CQ, "KD9TAW DE EM73" left
    /// CallingCq and queued "<DE> KD9TAW -12" for transmission — an over addressed to a
    /// station that does not exist, and the CQ run abandoned.
    ///
    /// UPSTREAM DOES THIS, and at the same two words. `pack77_1`
    /// (libtempo/vendor/wsjtx/lib/77bit/packjt77.f90:1175-1182) runs `chkcall` on w(1) AND
    /// w(2) and REFUSES to pack a Type 1/2 standard message unless both pass, exempting only
    /// DE/CQ/QRZ in the first slot and a hashed `<...>` in either. The ARRL Field Day packer
    /// (983-986) does the same with no exemption at all, and `chkcall.f90:3-4` is this
    /// predicate: "Check w to see if it could be a valid standard callsign or a valid
    /// compound callsign." `looks_like_call` is our spelling of it.
    ///
    /// The rule was already proven HERE, in one consumer: `inbox.rs`'s `is_standard` gates on
    /// `looks_like_call` over sender AND addressee for this exact reason ("A FREE-TEXT frame
    /// can masquerade as a structured one"). This moves it to the parse, where every other
    /// consumer gets it too.
    #[test]
    fn a_standard_message_needs_both_callsigns_to_be_callsigns() {
        // THE REPORT. Three-token free text of the shape a JS8 directed frame produces.
        // Each has a real callsign in the TO slot and a non-callsign in the FROM slot.
        for text in [
            "KR4FQG AGN 73",
            "KR4FQG TNX 73",
            "KR4FQG HI -07",
            "KR4FQG DE EM73",
            "KR4FQG SNR -12",
            "KR4FQG OM RRR",
        ] {
            let m = Msg::parse(text);
            assert!(
                matches!(m, Msg::Other(_)),
                "{text:?} is free text, not a message from a station called {:?}",
                m.sender()
            );
            assert_eq!(m.addressee(), None, "{text:?} addresses nobody");
        }

        // CONTROL — real traffic is untouched, one per arm the gate now guards.
        assert!(matches!(Msg::parse("KR4FQG W1ABC -07"), Msg::Report { .. }));
        assert!(matches!(
            Msg::parse("KR4FQG W1ABC R-07"),
            Msg::RReport { .. }
        ));
        assert!(matches!(Msg::parse("KR4FQG W1ABC FN31"), Msg::Grid { .. }));
        assert!(matches!(Msg::parse("KR4FQG W1ABC RR73"), Msg::Rr73 { .. }));
        assert!(matches!(Msg::parse("KR4FQG W1ABC RRR"), Msg::Rrr { .. }));
        assert!(matches!(Msg::parse("KR4FQG W1ABC 73"), Msg::Bye73 { .. }));
        // …and a Letter-Digit-Digit DX call is a REAL roger (inbox.rs names this one).
        assert!(Msg::parse("A79AA K2DEF 73").is_signoff());

        // CONTROL — compound and i3=4 hashed calls are callsigns. `looks_like_call`, not
        // `is_callsign`: a hashed/compound QSO frame must stay standard.
        assert!(matches!(
            Msg::parse("<W9XYZ> PJ4/K1ABC R-10"),
            Msg::RReport { .. }
        ));
        assert!(matches!(
            Msg::parse("PJ4/K1ABC <W9XYZ> -10"),
            Msg::Report { .. }
        ));

        // CONTROL — the UNRESOLVED hash is a callsign field too, and this one is load-
        // bearing on the air: a station answering several callers at once sends its call
        // hashed, and the receiver that has not learned it yet decodes `<...>`. Upstream
        // admits it by the same token shape (`index(w(1),'>').ge.5`), and `is_valid_hashed`
        // spells `...` out. If it ever stopped, a live QSO would stall with the frames
        // silently reclassified as free text.
        assert!(matches!(Msg::parse("<...> KD9TAW -12"), Msg::Report { .. }));
        assert!(matches!(Msg::parse("KD9TAW <...> RR73"), Msg::Rr73 { .. }));
        // …but arbitrary brackets are not a hash, and must not become one.
        assert!(matches!(Msg::parse("KD9TAW <HI> -12"), Msg::Other(_)));

        // CONTROL — the upstream exemption, kept: DE/CQ/QRZ may lead. A Tempo bare
        // broadcast ("DE <CALL> 73") still names its sender, which the decode row and the
        // spot builder both read. (inbox.rs routes it to chat on its own filter regardless.)
        assert_eq!(Msg::parse("DE KD9TAW 73").sender(), Some("KD9TAW"));
        assert_eq!(Msg::parse("QRZ W1ABC FN31").sender(), Some("W1ABC"));
        // …but the exemption is FIRST-SLOT ONLY, or the reported shape walks back in.
        assert!(matches!(Msg::parse("KD9TAW DE EM73"), Msg::Other(_)));

        // Field Day: the same gate, on the arm that has the same hole (upstream 983-986
        // exempts nothing here, and a Field Day exchange is always call-to-call).
        assert!(matches!(
            Msg::parse("W9XYZ K2DEF 3A WI"),
            Msg::FieldDay { .. }
        ));
        assert!(matches!(
            Msg::parse("W9XYZ K2DEF R 3A WI"),
            Msg::FieldDay { .. }
        ));
        assert!(matches!(Msg::parse("KR4FQG TNX 3A WI"), Msg::Other(_)));
        assert!(matches!(Msg::parse("HPE OM R 3A WI"), Msg::Other(_)));
    }

    #[test]
    fn r73_is_not_a_phantom_report() {
        // "R73" must NOT become RReport{snr:73}; it routes to free text.
        assert!(matches!(Msg::parse("K2DEF W9XYZ R73"), Msg::Other(_)));
        // Out-of-range bare numbers are not reports either.
        assert!(matches!(Msg::parse("K2DEF W9XYZ 99"), Msg::Other(_)));
    }

    #[test]
    fn strong_signal_reports_are_faithful_to_wsjtx() {
        // +35 must survive (the old +30 cap truncated it).
        assert_eq!(fmt_report(35), "+35");
        assert_eq!(fmt_report(49), "+49");
        assert_eq!(fmt_report(60), "+49"); // clamped at the WSJT-X ceiling
        assert!(matches!(
            Msg::parse("K2DEF W9XYZ +35"),
            Msg::Report { snr: 35, .. }
        ));
        assert!(matches!(
            Msg::parse("K2DEF W9XYZ R+35"),
            Msg::RReport { snr: 35, .. }
        ));
    }

    #[test]
    fn forms_roundtrip_through_text() {
        let cases = [
            Msg::Cq {
                de: "W9XYZ".into(),
                grid: "EN37".into(),
                dir: String::new(),
            },
            Msg::Cq {
                de: "W9XYZ".into(),
                grid: "EN37".into(),
                dir: "DX".into(),
            },
            Msg::Grid {
                to: "W9XYZ".into(),
                de: "K2DEF".into(),
                grid: "FN31".into(),
            },
            Msg::Report {
                to: "K2DEF".into(),
                de: "W9XYZ".into(),
                snr: -10,
            },
            Msg::Report {
                to: "K2DEF".into(),
                de: "W9XYZ".into(),
                snr: 5,
            },
            Msg::RReport {
                to: "W9XYZ".into(),
                de: "K2DEF".into(),
                snr: -12,
            },
            Msg::Rr73 {
                to: "K2DEF".into(),
                de: "W9XYZ".into(),
            },
            Msg::Rrr {
                to: "K2DEF".into(),
                de: "W9XYZ".into(),
            },
            Msg::Bye73 {
                to: "K2DEF".into(),
                de: "W9XYZ".into(),
            },
        ];
        for c in cases {
            assert_eq!(Msg::parse(&c.to_text()), c, "roundtrip failed for {c:?}");
        }
    }

    #[test]
    fn parses_known_text() {
        assert_eq!(
            Msg::parse("CQ W9XYZ EN37"),
            Msg::Cq {
                de: "W9XYZ".into(),
                grid: "EN37".into(),
                dir: String::new(),
            }
        );
        // Grid-less directed CQ (3 tokens) — WSJT-X emits this for compound
        // senders and some band plans; it must be a CQ, not free text.
        assert_eq!(
            Msg::parse("CQ DX K1ABC"),
            Msg::Cq {
                de: "K1ABC".into(),
                grid: String::new(),
                dir: "DX".into()
            }
        );
        assert_eq!(
            Msg::parse("CQ DX PJ4/K1ABC"),
            Msg::Cq {
                de: "PJ4/K1ABC".into(),
                grid: String::new(),
                dir: "DX".into()
            }
        );
        assert_eq!(Msg::parse("CQ DX K1ABC").to_text(), "CQ DX K1ABC");
        // Free text must NOT misread as a gridless directed CQ ("5" is no
        // callsign). (It still hits a PRE-EXISTING 3-token report quirk —
        // Report{to:"CQ"} — which predates the dir branch; assert only that
        // the new branch doesn't claim it.)
        assert!(!matches!(Msg::parse("CQ UP 5"), Msg::Cq { .. }));
        // Directed CQ: the modifier is preserved, de/grid still parse right.
        assert_eq!(
            Msg::parse("CQ DX W9XYZ EN37"),
            Msg::Cq {
                de: "W9XYZ".into(),
                grid: "EN37".into(),
                dir: "DX".into(),
            }
        );
        assert_eq!(
            Msg::parse("CQ DX W9XYZ EN37").to_text(),
            "CQ DX W9XYZ EN37",
            "directed CQ round-trips"
        );
        assert_eq!(
            Msg::parse("CQ 040 W9XYZ EN37").to_text(),
            "CQ 040 W9XYZ EN37",
            "kHz-QSY directed CQ round-trips"
        );
        assert_eq!(
            Msg::parse("K2DEF W9XYZ +05"),
            Msg::Report {
                to: "K2DEF".into(),
                de: "W9XYZ".into(),
                snr: 5
            }
        );
        assert_eq!(
            Msg::parse("W9XYZ K2DEF R-12"),
            Msg::RReport {
                to: "W9XYZ".into(),
                de: "K2DEF".into(),
                snr: -12
            }
        );
        assert_eq!(Msg::parse("K2DEF W9XYZ RR73").addressee(), Some("K2DEF"));
        assert_eq!(Msg::parse("CQ W9XYZ EN37").sender(), Some("W9XYZ"));
    }

    #[test]
    fn report_formatting() {
        assert_eq!(fmt_report(5), "+05");
        assert_eq!(fmt_report(-10), "-10");
        assert_eq!(fmt_report(0), "+00");
        assert_eq!(fmt_report(-99), "-30"); // clamped
    }

    #[test]
    fn field_day_forms() {
        let fd = Msg::FieldDay {
            to: "W9XYZ".into(),
            de: "K2DEF".into(),
            roger: false,
            class: "3A".into(),
            section: "WI".into(),
        };
        assert_eq!(fd.to_text(), "W9XYZ K2DEF 3A WI");
        assert_eq!(Msg::parse("W9XYZ K2DEF 3A WI"), fd);

        let fdr = Msg::FieldDay {
            to: "W9XYZ".into(),
            de: "K2DEF".into(),
            roger: true,
            class: "12A".into(),
            section: "IL".into(),
        };
        assert_eq!(fdr.to_text(), "W9XYZ K2DEF R 12A IL");
        assert_eq!(Msg::parse("W9XYZ K2DEF R 12A IL"), fdr);

        // Not confused with adjacent forms.
        assert!(matches!(
            Msg::parse("W9XYZ K2DEF R-12"),
            Msg::RReport { .. }
        ));
        assert!(matches!(Msg::parse("CQ FD W9XYZ EN37"), Msg::Cq { .. }));
        assert_eq!(Msg::parse("W9XYZ K2DEF 3A WI").addressee(), Some("W9XYZ"));
        assert_eq!(Msg::parse("W9XYZ K2DEF 3A WI").sender(), Some("K2DEF"));
    }
}

#[cfg(test)]
mod signed_by_tests {
    use super::*;

    /// The same over signed by the new call: the sender of a standard message, whole or hashed;
    /// in free text each word that is the old call, when both calls have the same shape. Nothing
    /// another station sent, and no free text across a change of shape, is touched.
    #[test]
    fn an_over_signed_by_the_new_call_changes_only_its_own_call() {
        let signed = |text: &str, was: &str, now: &str| Msg::parse(text).signed_by(was, now);
        let cases = [
            ("W1AW KD9TAW -05", "KD9TAW", "KD9TAW/P", "W1AW KD9TAW/P -05"),
            ("CQ KD9TAW EN52", "kd9taw", "W9XYZ", "CQ W9XYZ EN52"),
            ("W1AW <KD9TAW> RR73", "KD9TAW", "W9XYZ", "W1AW <W9XYZ> RR73"),
            ("KD9TAW W1AW R-07", "KD9TAW", "W9XYZ", "KD9TAW W1AW R-07"),
            (
                "W1AW KD9TAW TNX JOE",
                "KD9TAW",
                "W9XYZ",
                "W1AW W9XYZ TNX JOE",
            ),
            (
                "W1AW KD9TAW TNX JOE",
                "KD9TAW",
                "PJ4/KD9TAW",
                "W1AW KD9TAW TNX JOE",
            ),
            ("TNX JOE 73", "KD9TAW", "W9XYZ", "TNX JOE 73"),
        ];
        for (text, was, now, want) in cases {
            assert_eq!(signed(text, was, now).to_text(), want, "{text}");
        }
    }
}

#[cfg(test)]
mod lookup_call_tests {
    use super::*;

    /// A hashed call is looked up as the call inside its brackets, whole (a compound call keeps
    /// its prefix, as WSJT-X keeps it); the unresolved `<...>` is no call at all.
    #[test]
    fn a_hashed_call_is_looked_up_without_its_brackets_and_an_unresolved_one_never() {
        assert_eq!(lookup_call("<K1ABC>").as_deref(), Some("K1ABC"));
        assert_eq!(lookup_call(" <k1abc> ").as_deref(), Some("K1ABC"));
        assert_eq!(lookup_call("K1ABC").as_deref(), Some("K1ABC"));
        assert_eq!(lookup_call("<PJ4/K1ABC>").as_deref(), Some("PJ4/K1ABC"));
        assert_eq!(lookup_call("<...>"), None);
        assert_eq!(lookup_call(""), None);
    }
}

#[cfg(test)]
mod dual_frame_tests {
    use super::dual_frame_rr73;

    /// The shape WSJT-X 3.0.2's dual arm reads (`tokens_re`, `Decoder/decodedtext.cpp:14-46`,
    /// and five message words, `widgets/mainwindow.cpp:9295-9296`).
    #[test]
    fn the_dual_call_of_a_two_payload_frame() {
        assert_eq!(
            dual_frame_rr73("K1ABC RR73; W9XYZ <K5MGY> -08"),
            Some(("K1ABC", "K5MGY"))
        );
        assert_eq!(
            dual_frame_rr73("KD9TAW RR73; K1ABC <KH1/KH7Z> +03"),
            Some(("KD9TAW", "KH1/KH7Z"))
        );
        assert_eq!(
            dual_frame_rr73("K1ABC RR73; W9XYZ K5MGY -08"),
            Some(("K1ABC", "K5MGY"))
        );
        // Not a dual frame.
        for msg in [
            "K1ABC W9XYZ RR73",
            "K1ABC RR73",
            "K1ABC RR73; W9XYZ",
            "K1ABC RR73; W9XYZ <K5MGY>",
            "K1ABC 73; W9XYZ <K5MGY> -08",
            "CQ K5MGY EM12",
        ] {
            assert_eq!(dual_frame_rr73(msg), None, "{msg}");
        }
        // The unresolved hash is no word2, and a word4 makes six words.
        assert_eq!(dual_frame_rr73("K1ABC RR73; W9XYZ <...> -08"), None);
        assert_eq!(dual_frame_rr73("K1ABC RR73; W9XYZ K5MGY -08 EM12"), None);
    }
}
