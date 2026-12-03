//! Property tests for the DX cluster reader: [`parse_dx_spot`] and the [`ClusterSession`] that
//! cuts a node's byte stream into lines. A node is a stranger's server, so every line is outside
//! data.
//!
//! - A spot line in the shape every cluster software sends reads back as the spot it says
//!   (round trip over generated spotters, frequencies, calls, comments and times).
//! - The spots a session reads do not depend on where the network cut the stream.
//! - A spot line damaged any way, or any text at all, is read or refused, never a panic; what is
//!   read is a usable spot (a positive finite frequency, a spotter, a call) and its split offset,
//!   when it names one, is inside the range the reader promises.
//! - A node that never sends a newline cannot grow the session's buffer without bound.
//!
//! Every test is named `prop_…`: `cargo test -p tempo-net prop_` runs them all.

use super::*;
use proptest::prelude::*;

/// A callsign-shaped token: what a spotter or a DX call looks like on the wire. Never ends in a
/// login prompt's words, so a stream of these is never mistaken for a prompt.
fn a_call() -> impl Strategy<Value = String> {
    "[A-Z0-9]{1,3}[0-9][A-Z]{1,3}(/[A-Z0-9]{1,3})?"
}

/// A comment word: anything without whitespace or `:`, never shaped as the trailing time.
fn a_word() -> impl Strategy<Value = String> {
    "[A-Za-z0-9+./#!?éñ°-]{1,8}".prop_filter("not a time token", |w| !is_time_token(w))
}

/// A spot as its fields: (spotter, frequency in tenths of a kHz, call, comment words, time).
type Fields = (String, u64, String, Vec<String>, Option<String>);

fn a_spot() -> impl Strategy<Value = Fields> {
    (
        (a_call(), prop::sample::select(vec!["", "-#", "-2"])).prop_map(|(c, s)| c + s),
        1u64..2_500_000_000,
        a_call(),
        prop::collection::vec(a_word(), 0..6),
        prop::option::of("[0-2][0-9][0-5][0-9]Z"),
    )
}

/// The line a node sends for these fields, padded with the runs of spaces nodes use.
fn line_of((spotter, tenths, call, words, time): &Fields, pad: &[usize]) -> String {
    let sp = |i: usize| " ".repeat(1 + pad.get(i).copied().unwrap_or(0));
    let mut line = format!(
        "DX de {spotter}:{}{}.{}{}{call}{}",
        sp(0),
        tenths / 10,
        tenths % 10,
        sp(1),
        sp(2)
    );
    line.push_str(&words.join(" "));
    if let Some(t) = time {
        line.push_str(&sp(3));
        line.push_str(t);
    }
    line
}

fn spot_of((spotter, tenths, call, words, time): &Fields) -> ClusterSpot {
    ClusterSpot {
        spotter: spotter.to_ascii_uppercase(),
        dx_call: call.to_ascii_uppercase(),
        freq_khz: *tenths as f64 / 10.0,
        comment: words.join(" "),
        time_utc: time.clone(),
        received_unix: 0,
        corroborators: Vec::new(),
        rbn: false,
    }
}

/// A line a node sends that is not a spot: a banner, WWV, a talk line.
fn a_banner() -> impl Strategy<Value = String> {
    prop_oneof![
        Just("Hello W1AW, this is DXSpider".to_string()),
        Just("WWV de W0MU <18>:   SFI=150, A=5, K=1, No Storms".to_string()),
        Just("To ALL de N0XX: anyone on 6?".to_string()),
        "[A-Za-z0-9 ,.!]{0,40}",
    ]
}

/// One way to damage a spot line, by characters so the result stays text.
#[derive(Debug, Clone)]
enum Damage {
    Cut(prop::sample::Index),
    Insert(prop::sample::Index, String),
    Remove(prop::sample::Index),
    /// Replace a whitespace-separated token with a number a reader might choke on.
    Token(prop::sample::Index, &'static str),
}

fn damage() -> impl Strategy<Value = Damage> {
    let odd = prop::sample::select(vec![
        "NaN",
        "inf",
        "-inf",
        "1e309",
        "-0",
        "0",
        "-14025",
        "99999999999999999999999",
        "UP",
        "DN",
        "UPNaN",
        "DNinf",
        "QSX",
        "QSX NaN",
        "QSX 1e309",
        "UP 1e-400",
        ":",
        "",
        "é",
        "1234Z",
        "\u{0}",
        "\r",
    ]);
    prop_oneof![
        any::<prop::sample::Index>().prop_map(Damage::Cut),
        (any::<prop::sample::Index>(), "\\PC{1,4}|[\\x00-\\x1f]")
            .prop_map(|(i, s)| Damage::Insert(i, s)),
        any::<prop::sample::Index>().prop_map(Damage::Remove),
        (any::<prop::sample::Index>(), odd).prop_map(|(i, t)| Damage::Token(i, t)),
    ]
}

fn apply(line: &str, damages: &[Damage]) -> String {
    let mut chars: Vec<char> = line.chars().collect();
    for d in damages {
        match d {
            Damage::Cut(i) => chars.truncate(i.index(chars.len() + 1)),
            Damage::Insert(i, s) => {
                let at = i.index(chars.len() + 1);
                chars.splice(at..at, s.chars());
            }
            Damage::Remove(i) => {
                if !chars.is_empty() {
                    chars.remove(i.index(chars.len()));
                }
            }
            Damage::Token(i, t) => {
                let s: String = chars.iter().collect();
                let mut toks: Vec<&str> = s.split(' ').collect();
                let at = i.index(toks.len());
                toks[at] = t;
                chars = toks.join(" ").chars().collect();
            }
        }
    }
    chars.into_iter().collect()
}

/// What a read spot must be, whatever line it came from.
fn check_read(spot: &ClusterSpot) -> Result<(), TestCaseError> {
    prop_assert!(spot.freq_khz.is_finite() && spot.freq_khz > 0.0);
    prop_assert!(!spot.spotter.is_empty() && !spot.dx_call.is_empty());
    prop_assert!(spot.freq_mhz().is_finite());
    if let Some(off) = spot.split_offset_khz() {
        prop_assert!(
            off.is_finite() && (0.1..=20.0).contains(&off.abs()),
            "offset {off}"
        );
    }
    let mut rbn = spot.clone();
    rbn.rbn = true;
    let _ = rbn.skimmer_mode();
    Ok(())
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 256, ..ProptestConfig::default() })]

    /// A spot line reads back as the spot it says, however the node spaces it and in whatever
    /// case it writes the `DX de` prefix.
    #[test]
    fn prop_cluster_spot_lines_round_trip(
        fields in a_spot(),
        pad in prop::collection::vec(0usize..12, 4),
        lower in any::<bool>(),
    ) {
        let mut line = line_of(&fields, &pad);
        if lower {
            line.replace_range(..6, "dx de ");
        }
        prop_assert_eq!(parse_dx_spot(&line), Some(spot_of(&fields)));
    }

    /// The spots a session reads are the same whether the stream arrives whole or cut anywhere,
    /// with LF or CR LF line ends.
    #[test]
    fn prop_cluster_session_reads_the_same_spots_however_the_stream_is_cut(
        lines in prop::collection::vec(
            prop_oneof![
                3 => (a_spot(), prop::collection::vec(0usize..8, 4))
                    .prop_map(|(f, pad)| line_of(&f, &pad)),
                1 => a_banner(),
            ],
            0..12,
        ),
        crlf in any::<bool>(),
        cuts in prop::collection::vec(any::<prop::sample::Index>(), 0..10),
    ) {
        let end = if crlf { "\r\n" } else { "\n" };
        let stream: String = lines.iter().map(|l| format!("{l}{end}")).collect();
        let spots = |actions: Vec<Action>| -> Vec<ClusterSpot> {
            actions
                .into_iter()
                .filter_map(|a| match a {
                    Action::Spot(s) => Some(s),
                    Action::Send(_) => None,
                })
                .collect()
        };
        let whole = spots(ClusterSession::new("W1AW").feed(&stream));
        let expected: Vec<ClusterSpot> = lines.iter().filter_map(|l| parse_dx_spot(l)).collect();
        prop_assert_eq!(&whole, &expected);

        let chars: Vec<char> = stream.chars().collect();
        let mut at: Vec<usize> = cuts.iter().map(|i| i.index(chars.len() + 1)).collect();
        at.push(0);
        at.push(chars.len());
        at.sort_unstable();
        let mut session = ClusterSession::new("W1AW");
        let mut cut = Vec::new();
        for pair in at.windows(2) {
            let piece: String = chars[pair[0]..pair[1]].iter().collect();
            cut.extend(spots(session.feed(&piece)));
        }
        prop_assert_eq!(cut, whole);
    }

    /// A spot line damaged any number of ways is read as a usable spot or refused.
    #[test]
    fn prop_cluster_damaged_spot_lines_never_panic(
        fields in a_spot(),
        damages in prop::collection::vec(damage(), 1..6),
    ) {
        let line = apply(&line_of(&fields, &[0, 2, 4, 6]), &damages);
        if let Some(spot) = parse_dx_spot(&line) {
            check_read(&spot)?;
        }
    }

    /// Any text at all is read as a usable spot or refused; a `DX de ` in front of it reaches
    /// past the prefix check.
    #[test]
    fn prop_cluster_any_text_never_panics(s in "\\PC{0,80}|[\\s\\S]{0,80}", prefixed: bool) {
        let line = if prefixed { format!("DX de {s}") } else { s };
        if let Some(spot) = parse_dx_spot(&line) {
            check_read(&spot)?;
        }
    }

    /// Whatever a node sends, in any pieces, the session's held partial line stays bounded: a
    /// node that never sends a newline cannot grow it past its cap plus one piece.
    #[test]
    fn prop_cluster_session_buffer_stays_bounded(
        pieces in prop::collection::vec(
            prop_oneof!["[^\n]{0,3000}", "\\PC{0,200}", Just("\n".to_string())],
            1..20,
        ),
    ) {
        let mut session = ClusterSession::new("W1AW");
        for piece in &pieces {
            for action in session.feed(piece) {
                if let Action::Spot(spot) = action {
                    check_read(&spot)?;
                }
            }
            prop_assert!(session.buf.len() <= 8192, "held {} bytes", session.buf.len());
        }
    }
}
