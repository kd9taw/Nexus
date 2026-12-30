//! CW keyer text: F-key macro expansion + cut numbers, shared by the keyer back-ends
//! (CAT `send_morse`, soundcard, WinKeyer), and the one rule for which characters text may hand
//! a keyer ([`sendable`]). Pure + deterministic.
//! Casual/ragchew vocabulary (no contest serial/exchange).

/// The substitutions available to a CW macro. All borrowed; empty fields expand to "".
#[derive(Debug, Clone, Copy, Default)]
pub struct CwContext<'a> {
    /// The operator's own callsign — `{MYCALL}`.
    pub mycall: &'a str,
    /// The operator's own name — `{NAME}` (casual ragchew exchange).
    pub myname: &'a str,
    /// The operator's grid — `{MYGRID}`.
    pub mygrid: &'a str,
    /// The operator's US state/province — `{MYSTATE}` (from settings). Empty if unset.
    pub mystate: &'a str,
    /// The station being worked (the selected/active peer) — `!`.
    pub hiscall: &'a str,
    /// The worked station's name — `{HISNAME}` (from the QRZ lookup: nickname or name).
    /// Empty until a lookup resolves for the current call.
    pub hisname: &'a str,
    /// The worked station's US state — `{HISSTATE}` (from the QRZ lookup). Empty if unknown.
    pub hisstate: &'a str,
    /// The report being sent — `{RST}` (cut: 9→N, 0→T, e.g. "599" → "5NN").
    pub rst: &'a str,
    /// The Field Day class exchange — `{CLASS}` (e.g. "3A"). Empty outside Field Day,
    /// so an FD token collapses to nothing.
    pub class: &'a str,
    /// The Field Day ARRL/RAC section — `{SECTION}` (e.g. "WI"). Empty outside Field Day.
    pub section: &'a str,
    /// The running contest's sent exchange WITHOUT the signal report — `{EXCH}` for every
    /// contest that is not Field Day (`"4"` in CQ WW CW, `"5 MA"` for a W/VE station in CQ
    /// WW RTTY). Empty means "no such contest", and `{EXCH}` falls back to Field Day's
    /// `{CLASS} {SECTION}`, which is also empty outside Field Day.
    pub exch: &'a str,
    /// Every park of the operator's own activation — `{MYPARK}`, space-separated as an n-fer
    /// sends them ("US-1234 US-5678"). Empty with no park activation.
    pub myparks: &'a [String],
    /// The other station's park — `{HISPARK}` (the park being hunted). Empty if none.
    pub hispark: &'a str,
}

/// Expand a CW macro template into the literal text to key. Recognized tokens:
/// `{MYCALL}` `{NAME}` `{MYGRID}` `{MYSTATE}` `{RST}` (cut numbers), `!` (worked call),
/// `{HISNAME}` / `{HISSTATE}` (the worked station's QRZ name/state), `{MYPARK}` / `{HISPARK}`
/// (every park of my activation, the other station's park), the Field Day
/// exchange `{CLASS}` / `{SECTION}`, and `{EXCH}` — the running contest's exchange
/// ([`CwContext::exch`]) or, when none is supplied, Field Day's "`{CLASS} {SECTION}`"
/// (e.g. "3A WI").
/// The FD tokens are empty outside Field Day, and `{HISNAME}`/`{HISSTATE}` are empty until a
/// QRZ lookup resolves for the current call — an empty token collapses to nothing (like an
/// unfilled `{NAME}`). Unknown `{...}` tokens are left as-is so typos are visible rather than
/// silently dropped. Curly quotes and long dashes, as text pasted from elsewhere has them, become
/// the plain ones; any other typed text passes through unchanged.
pub fn expand(template: &str, ctx: &CwContext) -> String {
    let mut out = template.to_string();
    // Order matters only in that {RST} is cut; the rest are literal substitutions. The
    // brace-delimited tokens are distinct literals (e.g. "{HISNAME}" never contains "{NAME}"),
    // so replacement order among them is irrelevant.
    out = out.replace("{MYCALL}", ctx.mycall);
    out = out.replace("{NAME}", ctx.myname);
    out = out.replace("{MYGRID}", ctx.mygrid);
    out = out.replace("{MYSTATE}", ctx.mystate);
    out = out.replace("{HISNAME}", ctx.hisname);
    out = out.replace("{HISSTATE}", ctx.hisstate);
    out = out.replace("{MYPARK}", &ctx.myparks.join(" "));
    out = out.replace("{HISPARK}", ctx.hispark);
    out = out.replace("{RST}", &cut_numbers(ctx.rst));
    // Field Day exchange. `{EXCH}` is the full "CLASS SECTION"; trimmed so it (and the
    // whitespace-collapse below) leaves nothing when not operating FD (both fields blank).
    // Any other contest supplies its own exchange, which wins.
    out = out.replace("{CLASS}", ctx.class);
    out = out.replace("{SECTION}", ctx.section);
    let exch = if ctx.exch.trim().is_empty() {
        format!("{} {}", ctx.class, ctx.section)
    } else {
        ctx.exch.to_string()
    };
    out = out.replace("{EXCH}", exch.trim());
    // `!` = the worked station's call (the usual contest-macro shorthand).
    out = out.replace('!', ctx.hiscall);
    out = out
        .replace(['\u{2018}', '\u{2019}'], "'")
        .replace(['\u{201C}', '\u{201D}'], "\"")
        .replace(['\u{2013}', '\u{2014}'], "-");
    // Collapse runs of whitespace a substitution may have left (e.g. empty {NAME}),
    // and trim, so an unfilled token doesn't leave a double space mid-message.
    let collapsed = out.split_whitespace().collect::<Vec<_>>().join(" ");
    collapsed
}

/// International Morse for a character (lowercased), as a dit/dah (`.`/`-`) string;
/// `None` for an unsupported char (skipped when keying). Covers A–Z, 0–9, and the
/// punctuation a casual op uses (`. , ? / = + - ( ) : ; @ ' "`).
pub fn morse_code(ch: char) -> Option<&'static str> {
    Some(match ch.to_ascii_lowercase() {
        'a' => ".-",
        'b' => "-...",
        'c' => "-.-.",
        'd' => "-..",
        'e' => ".",
        'f' => "..-.",
        'g' => "--.",
        'h' => "....",
        'i' => "..",
        'j' => ".---",
        'k' => "-.-",
        'l' => ".-..",
        'm' => "--",
        'n' => "-.",
        'o' => "---",
        'p' => ".--.",
        'q' => "--.-",
        'r' => ".-.",
        's' => "...",
        't' => "-",
        'u' => "..-",
        'v' => "...-",
        'w' => ".--",
        'x' => "-..-",
        'y' => "-.--",
        'z' => "--..",
        '0' => "-----",
        '1' => ".----",
        '2' => "..---",
        '3' => "...--",
        '4' => "....-",
        '5' => ".....",
        '6' => "-....",
        '7' => "--...",
        '8' => "---..",
        '9' => "----.",
        '.' => ".-.-.-",
        ',' => "--..--",
        '?' => "..--..",
        '/' => "-..-.",
        '=' => "-...-",
        '+' => ".-.-.",
        '-' => "-....-",
        '(' => "-.--.",
        ')' => "-.--.-",
        ':' => "---...",
        ';' => "-.-.-.",
        '@' => ".--.-.",
        '\'' => ".----.",
        '"' => ".-..-.",
        _ => return None,
    })
}

/// ⛔ THE ONE RULE FOR THE CHARACTERS TEXT MAY HAND ANY CW KEYER: one with Morse in [`morse_code`]'s
/// table, but not `'` and `"`, which not every keyer is known to send ([`sendable_by`]), and never
/// `;`. The radio's own keyer takes the text inside a CAT command (Hamlib's
/// `send_morse`: `KY <text>;` to a Kenwood or an Elecraft, `KM1<text>;` to a newer Yaesu), and
/// those radios end a command at the first `;`: one in the text would end the keyer's command
/// early, and the radio would read the rest as a command of its own. No control character and
/// nothing without Morse either; a space is a word gap, not a character. Nexus's CAT keyer
/// (`tempo_audio::rig::Rig::cw_text_refusal`), a message that keyer would key, refused whole before
/// anything keys (`Engine::send_cw`), a TCI program's CW and the callbook's name and state
/// ([`sendable_text`]) all keep to this one rule, so they cannot drift apart.
pub fn sendable(ch: char) -> bool {
    !matches!(ch, ';' | '\'' | '"') && morse_code(ch).is_some()
}

/// The Hamlib models whose own manual lists `'` among the characters the radio's keyer takes: Icom's
/// command 17 table (IC-7300, IC-9700, IC-905, IC-7300MK2) and Kenwood's `KY` table (TS-590S,
/// TS-590SG, TS-990S, TS-890S). Those tables list `"` too, but no radio's keyer is handed one:
/// rigctld takes a `"` that starts a word, and the last one after it, as marks round its own
/// argument, and leaves them out with nothing said.
const KEYER_TAKES_APOSTROPHE: &[u32] = &[3073, 3081, 3090, 3094, 2031, 2037, 2039, 2041];

/// [`sendable`] for the own keyer of the radio with this Hamlib model number: `'` too where its
/// manual lists it.
pub fn sendable_by(rig_model: u32, ch: char) -> bool {
    sendable(ch) || (ch == '\'' && KEYER_TAKES_APOSTROPHE.contains(&rig_model))
}

/// Whether a WinKeyer is handed `ch`. Its data sheet (WinKeyer 3.1 IC, Rev 1.3, p. 17) keys `'` as WG
/// and `"` as RR run together, which are their Morse.
pub fn winkeyer_sends(ch: char) -> bool {
    ch.is_ascii_alphanumeric() || " /?.,=+-'\"".contains(ch)
}

/// Why the radio's own keyer is not handed `c`, a character [`sendable_by`] refuses, in the CW
/// screen's words: the one sentence the CAT keyer's own check and a message refused whole before
/// anything keys both say.
pub fn keyer_refusal(c: char) -> String {
    if c == ';' {
        "CW not sent: \";\" is never handed to the radio's own keyer, because Kenwood, Yaesu and \
         Elecraft radios read it as the end of a command. Take it out of the message."
            .to_string()
    } else if matches!(c, '\'' | '"') {
        format!(
            "CW not sent: Nexus does not send {c} with this radio's own keyer. Take it out of the \
             message, or pick another keyer."
        )
    } else {
        let shown = if c.is_control() {
            c.escape_default().to_string()
        } else {
            c.to_string()
        };
        format!(
            "CW not sent: Nexus has no Morse for \"{shown}\", so it is never handed to the \
             radio's own keyer. Take it out of the message."
        )
    }
}

/// `text` from outside Nexus that a macro keys (a callbook's name or state), with every character
/// [`sendable`] refuses taken out and the rest kept: `BOB;SMITH` keys `BOBSMITH`, never the `;`
/// and never nothing. Words stay apart by one space; trimmed.
pub fn sendable_text(text: &str) -> String {
    text.split_whitespace()
        .map(|word| word.chars().filter(|c| sendable(*c)).collect::<String>())
        .filter(|word| !word.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

/// The key-down / key-up schedule for `text` as Morse — the timing the **serial
/// keyline** back-end walks to toggle a DTR/RTS line (the rig, in CW mode, shapes the
/// actual envelope). Each entry is `(key_down, duration_ms)`. PARIS timing: dit =
/// 1.2/wpm s, dah = 3 dits, intra-char gap = 1 dit, inter-char = 3 dits, word = 7 dits.
/// Unsupported chars are skipped. Empty/blank text → empty schedule. The first entry is
/// always a key-down (no leading gap); there is no trailing gap.
pub fn morse_key_events(text: &str, wpm: u32) -> Vec<(bool, u32)> {
    let dit = (1200 / wpm.clamp(5, 60)).max(1);
    let mut ev: Vec<(bool, u32)> = Vec::new();
    // Append a gap only between real elements (never leading), coalescing adjacent gaps.
    let gap = |ev: &mut Vec<(bool, u32)>, ms: u32| {
        if ev.is_empty() {
            return;
        }
        match ev.last_mut() {
            Some(last) if !last.0 => last.1 += ms,
            _ => ev.push((false, ms)),
        }
    };
    for word in text.split_whitespace() {
        gap(&mut ev, 7 * dit); // inter-word (no-op before the first word)
        let mut first_char = true;
        for ch in word.chars() {
            let Some(code) = morse_code(ch) else { continue };
            if !first_char {
                gap(&mut ev, 3 * dit); // inter-character
            }
            first_char = false;
            for (i, el) in code.chars().enumerate() {
                if i > 0 {
                    gap(&mut ev, dit); // intra-character
                }
                ev.push((true, if el == '-' { 3 * dit } else { dit }));
            }
        }
    }
    ev
}

/// Generate keyed-tone PCM (mono f32 in -1..1) for `text` as Morse — the **soundcard
/// CW** back-end (rig in USB; the app keys an audio tone). PARIS timing: dit =
/// 1.2/wpm s, dah = 3 dits, intra-char gap = 1 dit, inter-char = 3 dits, word = 7 dits.
/// A ~5 ms raised-cosine rise/fall on every element kills key clicks. `pitch_hz` is the
/// CW tone (e.g. 600). Empty text → empty buffer.
pub fn morse_samples(text: &str, wpm: u32, pitch_hz: f32, sample_rate: u32) -> Vec<f32> {
    let wpm = wpm.clamp(5, 60) as f32;
    let sr = sample_rate.max(1) as f32;
    let dit_n = ((1.2 / wpm) * sr).max(1.0) as usize;
    let ramp_n = (((0.005 * sr) as usize).max(1)).min(dit_n / 2 + 1);
    let step = 2.0 * std::f32::consts::PI * pitch_hz / sr;
    let mut out = Vec::new();
    let mut phase = 0.0f32;
    for (wi, word) in text.split_whitespace().enumerate() {
        if wi > 0 {
            append_gap(&mut out, dit_n * 7); // word gap
        }
        for (ci, ch) in word.chars().enumerate() {
            let Some(code) = morse_code(ch) else { continue };
            if ci > 0 {
                append_gap(&mut out, dit_n * 3); // inter-character gap
            }
            for (ei, el) in code.chars().enumerate() {
                if ei > 0 {
                    append_gap(&mut out, dit_n); // intra-character gap (1 dit)
                }
                let dits = if el == '-' { 3 } else { 1 };
                append_tone(&mut out, dit_n * dits, ramp_n, step, &mut phase);
            }
        }
    }
    out
}

/// Keying duration of `text` as Morse at `wpm`, in milliseconds — the exact time
/// [`morse_samples`] would produce (dit = 1200/wpm ms; dah 3, intra-char gap 1,
/// inter-char gap 3, inter-word gap 7). The radio loop uses this to pace a word-by-word
/// CW send so at most one word sits in the rig's keyer buffer (Stop TX can drop the rest).
pub fn morse_duration_ms(text: &str, wpm: u32) -> f64 {
    let unit = 1200.0 / wpm.clamp(5, 60) as f64;
    let mut units = 0.0f64;
    for (wi, word) in text.split_whitespace().enumerate() {
        if wi > 0 {
            units += 7.0; // word gap
        }
        for (ci, ch) in word.chars().enumerate() {
            let Some(code) = morse_code(ch) else { continue };
            if ci > 0 {
                units += 3.0; // inter-character gap
            }
            for (ei, el) in code.chars().enumerate() {
                if ei > 0 {
                    units += 1.0; // intra-character gap
                }
                units += if el == '-' { 3.0 } else { 1.0 };
            }
        }
    }
    units * unit
}

fn append_gap(out: &mut Vec<f32>, n: usize) {
    out.extend(std::iter::repeat_n(0.0, n));
}

fn append_tone(out: &mut Vec<f32>, n: usize, ramp_n: usize, step: f32, phase: &mut f32) {
    for i in 0..n {
        // Raised-cosine envelope on the leading/trailing `ramp_n` samples.
        let env = if i < ramp_n {
            0.5 - 0.5 * (std::f32::consts::PI * i as f32 / ramp_n as f32).cos()
        } else if i + ramp_n >= n {
            0.5 - 0.5 * (std::f32::consts::PI * (n - 1 - i) as f32 / ramp_n as f32).cos()
        } else {
            1.0
        };
        out.push(env * phase.sin());
        *phase += step;
    }
}

/// Casual CW "cut numbers": speed up the report by sending letters for the common
/// digits — 9→N, 0→T (so "599" → "5NN", "579" → "57N"). Other digits are left alone
/// (casual ops rarely cut 1→A/5→E). Non-digits pass through.
pub fn cut_numbers(s: &str) -> String {
    s.chars()
        .map(|c| match c {
            '9' => 'N',
            '0' => 'T',
            other => other,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ctx<'a>() -> CwContext<'a> {
        CwContext {
            mycall: "W9XYZ",
            myname: "ALEX",
            mygrid: "EN61",
            mystate: "WI",
            hiscall: "K2DEF",
            hisname: "BOB",
            hisstate: "OH",
            rst: "599",
            class: "3A",
            section: "WI",
            exch: "",
            myparks: &[],
            hispark: "",
        }
    }

    #[test]
    fn cut_numbers_only_touches_9_and_0() {
        assert_eq!(cut_numbers("599"), "5NN");
        assert_eq!(cut_numbers("579"), "57N");
        assert_eq!(cut_numbers("000"), "TTT");
        assert_eq!(cut_numbers("123"), "123"); // casual cut leaves these
    }

    #[test]
    fn expands_the_casual_tokens() {
        let c = ctx();
        assert_eq!(
            expand("CQ CQ DE {MYCALL} {MYCALL} K", &c),
            "CQ CQ DE W9XYZ W9XYZ K"
        );
        assert_eq!(expand("{MYCALL}", &c), "W9XYZ");
        // The default F2 answer macro.
        assert_eq!(
            expand("! DE {MYCALL} UR {RST} {RST} NAME {NAME} {NAME} HW? !", &c),
            "K2DEF DE W9XYZ UR 5NN 5NN NAME ALEX ALEX HW? K2DEF",
        );
        assert_eq!(expand("{MYGRID}", &c), "EN61");
    }

    #[test]
    fn expands_state_and_worked_station_tokens() {
        let c = ctx();
        // My QTH + addressing the other op by his QRZ name.
        assert_eq!(
            expand(
                "! DE {MYCALL} UR {RST} QTH {MYSTATE} NAME {NAME} HW CPY BOB? !",
                &c
            ),
            "K2DEF DE W9XYZ UR 5NN QTH WI NAME ALEX HW CPY BOB? K2DEF",
        );
        assert_eq!(expand("R FB {HISNAME}", &c), "R FB BOB");
        assert_eq!(expand("{HISSTATE}", &c), "OH");
        // {HISNAME}/{HISSTATE}/{MYSTATE} are empty until known → collapse cleanly, no double space.
        let bare = CwContext {
            mycall: "W9XYZ",
            hiscall: "K2DEF",
            ..Default::default()
        };
        assert_eq!(expand("R TU {HISNAME} DE {MYCALL}", &bare), "R TU DE W9XYZ");
        assert_eq!(expand("QTH {MYSTATE}", &bare), "QTH");
        // {HISNAME} must NOT be touched by the {NAME} substitution.
        assert_eq!(expand("{NAME} vs {HISNAME}", &c), "ALEX vs BOB");
    }

    /// ⭐ **`{MYPARK}` is every park of the activation, as an n-fer sends them on CW** —
    /// "US-1234 US-5678" — and `{HISPARK}` the other station's. No activation, no hunted park:
    /// each collapses like an unfilled `{NAME}`.
    #[test]
    fn expands_the_park_tokens() {
        let one = ["US-1234".to_string()];
        let two = ["US-1234".to_string(), "US-5678".to_string()];
        let pota = CwContext {
            mycall: "W9XYZ",
            mystate: "WI",
            hiscall: "K2DEF",
            rst: "599",
            myparks: &one,
            hispark: "US-0042",
            ..Default::default()
        };
        let f2 = "! UR {RST} {RST} {MYSTATE} {MYPARK} BK";
        assert_eq!(expand(f2, &pota), "K2DEF UR 5NN 5NN WI US-1234 BK");
        assert_eq!(
            expand(
                f2,
                &CwContext {
                    myparks: &two,
                    ..pota
                }
            ),
            "K2DEF UR 5NN 5NN WI US-1234 US-5678 BK"
        );
        assert_eq!(expand("P2P {HISPARK}", &pota), "P2P US-0042");
        let none = CwContext {
            myparks: &[],
            hispark: "",
            ..pota
        };
        assert_eq!(expand(f2, &none), "K2DEF UR 5NN 5NN WI BK");
        assert_eq!(expand("P2P {HISPARK} TU", &none), "P2P TU");
    }

    #[test]
    fn expands_the_field_day_exchange_tokens() {
        let c = ctx();
        assert_eq!(expand("{CLASS}", &c), "3A");
        assert_eq!(expand("{SECTION}", &c), "WI");
        assert_eq!(expand("{EXCH}", &c), "3A WI");
        // A default FD call macro sends the exchange twice for copy.
        assert_eq!(
            expand("! DE {MYCALL} {EXCH} {EXCH} K", &c),
            "K2DEF DE W9XYZ 3A WI 3A WI K",
        );
        // Outside Field Day class/section are empty → the FD tokens collapse cleanly,
        // just like an unfilled {NAME}, leaving no stray double space.
        let off = CwContext {
            mycall: "W9XYZ",
            ..Default::default()
        };
        assert_eq!(expand("{CLASS}", &off), "");
        assert_eq!(expand("{SECTION}", &off), "");
        assert_eq!(expand("{EXCH}", &off), "");
        assert_eq!(expand("! DE {MYCALL} {EXCH} K", &off), "DE W9XYZ K");
    }

    /// ⭐ **`{EXCH}` is the running contest's exchange when the caller supplies one** — the
    /// zone in CQ WW CW, the zone and state of a W/VE station in CQ WW RTTY — and Field
    /// Day's class + section only when it does not.
    #[test]
    fn exch_is_the_contest_exchange_when_the_caller_supplies_one() {
        let cq_ww = CwContext {
            mycall: "W9XYZ",
            hiscall: "DL1ABC",
            rst: "599",
            exch: "4",
            ..Default::default()
        };
        assert_eq!(expand("! {RST} {EXCH}", &cq_ww), "DL1ABC 5NN 4");
        let w_ve = CwContext {
            exch: "5 MA",
            ..cq_ww
        };
        assert_eq!(expand("{EXCH} {EXCH}", &w_ve), "5 MA 5 MA");
        // A contest exchange does not reach the Field Day tokens.
        assert_eq!(expand("{CLASS}{SECTION}", &w_ve), "");
        // POSITIVE CONTROL: with no contest exchange supplied, `{EXCH}` is Field Day's
        // pair exactly as it has always been.
        assert_eq!(expand("{EXCH}", &ctx()), "3A WI");
    }

    #[test]
    fn empty_fields_do_not_leave_double_spaces() {
        let c = CwContext {
            mycall: "W9XYZ",
            ..Default::default()
        };
        // No worked call yet and no name → tokens collapse cleanly.
        assert_eq!(expand("! DE {MYCALL} NAME {NAME} K", &c), "DE W9XYZ NAME K");
    }

    /// Text pasted from a mail or a page has curly quotes and long dashes: the plain ones are keyed.
    #[test]
    fn curly_quotes_and_long_dashes_become_the_plain_ones() {
        assert_eq!(
            expand(
                "I\u{2019}M \u{2018}OK\u{2019} \u{201C}73\u{201D} A\u{2013}B \u{2014} K",
                &ctx()
            ),
            "I'M 'OK' \"73\" A-B - K"
        );
    }

    #[test]
    fn plain_text_passes_through() {
        let c = ctx();
        assert_eq!(expand("RR FB ON THE NICE SIG", &c), "RR FB ON THE NICE SIG");
    }

    #[test]
    fn morse_code_table_basics() {
        assert_eq!(morse_code('E'), Some("."));
        assert_eq!(morse_code('t'), Some("-")); // case-insensitive
        assert_eq!(morse_code('5'), Some("....."));
        assert_eq!(morse_code('?'), Some("..--.."));
        assert_eq!(morse_code(' '), None); // spaces are word gaps, not a glyph
        assert_eq!(morse_code('#'), None);
        assert_eq!(morse_code('\''), Some(".----."));
        assert_eq!(morse_code('"'), Some(".-..-."));
    }

    /// ⛔ WHAT TEXT MAY HAND A KEYER, BY VALUE: the letters in either case, the digits and
    /// `. , ? / = + - ( ) : @`, and nothing else. Never `;`, which has Morse in the table but ends
    /// a command on a Kenwood, Yaesu or Elecraft radio; no control character (a line break ends
    /// rigctld's own command), no space, nothing outside ASCII.
    #[test]
    fn sendable_is_the_morse_table_without_the_semicolon_and_nothing_else() {
        assert_eq!(morse_code(';'), Some("-.-.-."), "premise: `;` has Morse");
        let sendable_below_256: String = (0u32..256)
            .filter_map(char::from_u32)
            .filter(|c| sendable(*c))
            .collect();
        assert_eq!(
            sendable_below_256,
            "()+,-./0123456789:=?@ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
        );
        // `'` and `"` have Morse; a radio's keyer gets `'` where its manual lists it, and no `"`.
        for c in ['\'', '"'] {
            assert!(morse_code(c).is_some() && !sendable(c), "{c}");
            assert_eq!(sendable_by(3073, c), c == '\'', "IC-7300: {c}");
            assert!(!sendable_by(1042, c), "an FTDX10's manual lists no {c}");
        }
        assert!(!sendable_by(3073, ';') && sendable_by(1042, 'A'), "CONTROL");
        // A line separator, a dotless i, the Kelvin sign, a full-width A, 0 and `;`.
        for c in [
            '\u{2028}', '\u{131}', '\u{212A}', '\u{FF21}', '\u{FF10}', '\u{FF1B}',
        ] {
            assert!(!sendable(c), "{c:?}");
        }
    }

    /// A callbook name or state keeps what the keyers send and loses the rest, so it still keys:
    /// a `;`, a control character, a character with no Morse (an apostrophe, an accented letter)
    /// is taken out, never the whole text. CONTROL: text the keyers send comes back as it was.
    #[test]
    fn sendable_text_drops_what_no_keyer_may_be_handed_and_keeps_the_rest() {
        assert_eq!(sendable_text("BOB;FA00007000000"), "BOBFA00007000000");
        assert_eq!(sendable_text("O;H"), "OH");
        assert_eq!(sendable_text("O'Brien"), "OBrien");
        assert_eq!(sendable_text("José"), "Jos");
        assert_eq!(sendable_text("\u{1b}[2J;Al"), "2JAl");
        assert_eq!(sendable_text("  Mary \t Ann\n"), "Mary Ann");
        assert_eq!(sendable_text("; ;"), "");
        // CONTROL: text every keyer sends is kept as it was.
        assert_eq!(sendable_text("Bob"), "Bob");
        assert_eq!(sendable_text("Jean-Luc (JL)"), "Jean-Luc (JL)");
        assert_eq!(sendable_text("OH"), "OH");
    }

    #[test]
    fn morse_key_events_paris_timing() {
        let dit = 60u32; // 1200/20 at 20 wpm
        assert_eq!(morse_key_events("E", 20), vec![(true, dit)]); // single dit
        assert_eq!(morse_key_events("T", 20), vec![(true, 3 * dit)]); // single dah
                                                                      // "A" = ".-": dit, intra-char gap (1 dit), dah
        assert_eq!(
            morse_key_events("A", 20),
            vec![(true, dit), (false, dit), (true, 3 * dit)]
        );
        // "EE" (one word): dit, inter-char gap (3 dits), dit
        assert_eq!(
            morse_key_events("EE", 20),
            vec![(true, dit), (false, 3 * dit), (true, dit)]
        );
        // "E E" (two words): dit, word gap (7 dits), dit — no leading/trailing gap
        assert_eq!(
            morse_key_events("E E", 20),
            vec![(true, dit), (false, 7 * dit), (true, dit)]
        );
        // blank / empty → nothing; unsupported chars skipped; first event is always key-DOWN
        assert!(morse_key_events("   ", 20).is_empty());
        assert!(morse_key_events("", 20).is_empty());
        assert_eq!(morse_key_events("E#", 20), vec![(true, dit)]); // '#' skipped
        assert!(
            morse_key_events("CQ", 20).first().unwrap().0,
            "no leading gap"
        );
    }

    #[test]
    fn morse_samples_have_correct_timing_and_amplitude() {
        let sr = 12_000u32;
        let wpm = 20u32;
        let dit_n = ((1.2 / wpm as f32) * sr as f32) as usize; // 720 samples

        // "E" = one dit.
        assert_eq!(morse_samples("E", wpm, 600.0, sr).len(), dit_n);
        // "T" = one dah = 3 dits.
        assert_eq!(morse_samples("T", wpm, 600.0, sr).len(), 3 * dit_n);
        // "EE" = dit + 3-dit inter-char gap + dit = 5 dits.
        assert_eq!(morse_samples("EE", wpm, 600.0, sr).len(), 5 * dit_n);
        // Two words add a 7-dit word gap: "E E" = dit + 7-dit gap + dit = 9 dits.
        assert_eq!(morse_samples("E E", wpm, 600.0, sr).len(), 9 * dit_n);

        // Samples stay in range and the envelope starts/ends near zero (no click).
        let s = morse_samples("E", wpm, 600.0, sr);
        assert!(s.iter().all(|&x| (-1.0..=1.0).contains(&x)));
        assert!(s[0].abs() < 0.1, "soft attack");
        assert!(s[s.len() - 1].abs() < 0.1, "soft decay");

        assert!(morse_samples("", wpm, 600.0, sr).is_empty());
        assert!(
            morse_samples("#", wpm, 600.0, sr).is_empty(),
            "unsupported char keys nothing"
        );
    }

    #[test]
    fn morse_duration_matches_the_paris_calibration() {
        // "PARIS" is the classic WPM yardstick = 50 dit-units WITH its trailing word space;
        // the word's own keying (no trailing space) is 43 units. At 20 WPM a dit is 60 ms.
        assert!((morse_duration_ms("PARIS", 20) - 43.0 * 60.0).abs() < 1e-6);
        // "E" is one dit; two words insert a 7-dit gap: "E E" = 1 + 7 + 1 = 9 units.
        assert!((morse_duration_ms("E", 20) - 60.0).abs() < 1e-6);
        assert!((morse_duration_ms("E E", 20) - 9.0 * 60.0).abs() < 1e-6);
        // Duration scales inversely with speed: 40 WPM is half the time of 20.
        assert!(
            (morse_duration_ms("PARIS", 40) - morse_duration_ms("PARIS", 20) / 2.0).abs() < 1e-6
        );
    }
}
