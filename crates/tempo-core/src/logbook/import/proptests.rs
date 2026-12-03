//! Property tests for the ADIF, ADX and Cabrillo readers: an import file is outside data (another
//! logger's export, a download from a logbook service, a WSJT-X Logged ADIF datagram), and a
//! reader that loses or shifts a field corrupts the operator's log.
//!
//! - ROUND TRIP: a contact read from generated ADIF, written back as the operator's own log
//!   writes it, reads back as the same contact, and writing it again gives the same bytes.
//! - NO SILENT CORRUPTION: every free-text and passthrough value a record carries is the value
//!   the import holds — whatever characters it holds (`<`, `>`, `:`, a tag's text, line breaks,
//!   NUL, any plane), whatever case the tags are in, with or without a header, a data-type
//!   suffix, or text between fields. A length that is shorter than its value reads its first
//!   bytes, as ADIF defines; a length past the end of the text reads as empty and is noted. No
//!   other field moves.
//! - NEVER PANICS: a valid file damaged any way (cut, characters inserted or removed, tags that
//!   lie about their length by up to `u64::MAX`, unclosed tags, stray `<EOR>`s) goes through the
//!   whole import — read, preview, report, the log's own import — without a panic; and it never
//!   reads more records than it has `<EOR>` tags.
//!
//! Every test is named `prop_…`: `cargo test -p tempo-core prop_` runs them.

use super::*;
use crate::logbook::{adif_record_own_log, parse_adif, Logbook};
use proptest::prelude::*;

/// Unix seconds for a UTC date and time — a reference written here, not the reader's own.
fn unix(y: i64, m: i64, d: i64, h: i64, mi: i64, s: i64) -> u64 {
    // Days from the civil date (the proleptic Gregorian count).
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    (days * 86_400 + h * 3600 + mi * 60 + s) as u64
}

/// A value with the characters that break a reader that does not count bytes: markup, a tag's
/// own text, line breaks, NUL, multi-byte characters.
fn a_value() -> impl Strategy<Value = String> {
    let piece = prop_oneof![
        3 => "[a-zA-Z0-9 ]{1,6}",
        1 => prop::sample::select(vec![
            "<", ">", ":", "<EOR>", "<eor>", "<EOH>", "<eoh>", "<CALL:4>W1AW", "<NAME:3>", "\r\n",
            "\n", "\u{0}", "é", "漢", "😀", "\u{feff}", "<ADX>", "START-OF-LOG:",
        ])
        .prop_map(str::to_string),
        1 => "\\PC{1,3}",
    ];
    prop::collection::vec(piece, 1..6).prop_map(|v| v.concat())
}

/// A field name the reader does not model, so it is kept verbatim in the passthrough.
fn a_passthrough_name() -> impl Strategy<Value = String> {
    "APP_PROPTEST_[A-Z0-9]{1,6}"
}

/// A generated contact as the fields a file gives it.
#[derive(Debug, Clone)]
struct Contact {
    call: String,
    date: (i64, i64, i64),
    time: (i64, i64, i64),
    band: &'static str,
    mode: &'static str,
    /// NAME, QTH, COMMENT, NOTES, each maybe absent.
    text: [Option<String>; 4],
    passthrough: Vec<(String, String)>,
}

const TEXT_TAGS: [&str; 4] = ["NAME", "QTH", "COMMENT", "NOTES"];

fn a_contact() -> impl Strategy<Value = Contact> {
    (
        "[A-Z0-9]{1,3}[0-9][A-Z]{1,3}(/[A-Z0-9]{1,3})?",
        (1970i64..2100, 1i64..=12, 1i64..=28),
        (0i64..24, 0i64..60, 0i64..60),
        prop::sample::select(vec!["160m", "40m", "20m", "6m", "2m", "70cm"]),
        prop::sample::select(vec!["CW", "FT8", "RTTY", "FM"]),
        [
            prop::option::of(a_value()),
            prop::option::of(a_value()),
            prop::option::of(a_value()),
            prop::option::of(a_value()),
        ],
        prop::collection::btree_map(a_passthrough_name(), a_value(), 0..4),
    )
        .prop_map(|(call, date, time, band, mode, text, pass)| Contact {
            call,
            date,
            time,
            band,
            mode,
            text,
            passthrough: pass.into_iter().collect(),
        })
}

/// How a file spells a contact: tag case, a data-type suffix, text between fields, field order.
#[derive(Debug, Clone)]
struct Spelling {
    lower: bool,
    typed: bool,
    between: &'static str,
    order: Vec<prop::sample::Index>,
}

fn a_spelling() -> impl Strategy<Value = Spelling> {
    (
        any::<bool>(),
        any::<bool>(),
        prop::sample::select(vec!["", " ", "\r\n", " junk ", "é "]),
        prop::collection::vec(any::<prop::sample::Index>(), 0..8),
    )
        .prop_map(|(lower, typed, between, order)| Spelling {
            lower,
            typed,
            between,
            order,
        })
}

impl Contact {
    fn fields(&self) -> Vec<(String, String)> {
        let (y, m, d) = self.date;
        let (h, mi, s) = self.time;
        let mut f = vec![
            ("CALL".to_string(), self.call.clone()),
            ("QSO_DATE".to_string(), format!("{y:04}{m:02}{d:02}")),
            ("TIME_ON".to_string(), format!("{h:02}{mi:02}{s:02}")),
            // An off time, so a midnight start is a measured time, not a date-only import.
            ("TIME_OFF".to_string(), format!("{h:02}{mi:02}{s:02}")),
            ("BAND".to_string(), self.band.to_string()),
            ("MODE".to_string(), self.mode.to_string()),
        ];
        for (tag, v) in TEXT_TAGS.iter().zip(&self.text) {
            if let Some(v) = v {
                f.push((tag.to_string(), v.clone()));
            }
        }
        f.extend(self.passthrough.iter().cloned());
        f
    }

    /// The record's ADIF text, spelled as `sp` says, every length in bytes.
    fn adif(&self, sp: &Spelling) -> String {
        let mut fields = self.fields();
        for (k, i) in sp.order.iter().enumerate() {
            let n = fields.len();
            fields.swap(k % n, i.index(n));
        }
        let mut out = String::new();
        for (name, value) in &fields {
            let name = if sp.lower {
                name.to_ascii_lowercase()
            } else {
                name.clone()
            };
            let ty = if sp.typed { ":S" } else { "" };
            out.push_str(&format!(
                "<{name}:{}{ty}>{value}{}",
                value.len(),
                sp.between
            ));
        }
        out.push_str(if sp.lower { "<eor>\n" } else { "<EOR>\n" });
        out
    }
}

/// The value the log holds for a free-text field: trimmed, and absent when nothing is left.
fn held(v: &Option<String>) -> Option<String> {
    v.as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

/// A whole file: an optional header, then the records.
fn a_file() -> impl Strategy<Value = (bool, Vec<(Contact, Spelling)>)> {
    (
        any::<bool>(),
        prop::collection::vec((a_contact(), a_spelling()), 1..4),
    )
}

fn file_text(header: bool, records: &[(Contact, Spelling)]) -> String {
    let mut text = if header {
        crate::logbook::adif_header()
    } else {
        String::new()
    };
    for (c, sp) in records {
        text.push_str(&c.adif(sp));
    }
    text
}

/// One way to damage a file, by characters so it stays text.
#[derive(Debug, Clone)]
enum Damage {
    Cut(prop::sample::Index),
    Insert(prop::sample::Index, String),
    Remove(prop::sample::Index, usize),
}

fn damage() -> impl Strategy<Value = Damage> {
    let inserted = prop_oneof![
        prop::sample::select(vec![
            "<CALL:18446744073709551615>",
            "<NOTES:99999999999999999999999>",
            "<NAME:-1>",
            "<QSO_DATE:4294967296>",
            "<TIME_ON:3>",
            "<:5>",
            "<X:5:>",
            "<EOR>",
            "<eor",
            "<EOH>",
            "<",
            ">",
            "<<>>",
            "<CALL:5>",
            "<APP_X:0>",
            "<QSO_DATE:8>2024é101",
            "<TIME_ON:6>12é456",
            "\u{feff}",
            "<?xml",
            "START-OF-LOG: 3.0\n",
        ])
        .prop_map(str::to_string),
        "\\PC{1,4}",
    ];
    prop_oneof![
        any::<prop::sample::Index>().prop_map(Damage::Cut),
        (any::<prop::sample::Index>(), inserted).prop_map(|(i, s)| Damage::Insert(i, s)),
        (any::<prop::sample::Index>(), 1usize..12).prop_map(|(i, n)| Damage::Remove(i, n)),
    ]
}

fn apply(text: &str, damages: &[Damage]) -> String {
    let mut chars: Vec<char> = text.chars().collect();
    for d in damages {
        match d {
            Damage::Cut(i) => chars.truncate(i.index(chars.len() + 1)),
            Damage::Insert(i, s) => {
                let at = i.index(chars.len() + 1);
                chars.splice(at..at, s.chars());
            }
            Damage::Remove(i, n) => {
                if !chars.is_empty() {
                    let at = i.index(chars.len());
                    let end = (at + n).min(chars.len());
                    chars.drain(at..end);
                }
            }
        }
    }
    chars.into_iter().collect()
}

/// The whole import of `text`, as the app runs it: read, preview, report, the log's import.
fn import_all(text: &str) {
    if let Ok(source) = read_file(text) {
        let _ = preview(&source);
        let _ = report(&source, (0, 0, 0), false);
        let _ = report(&source, (0, 0, 0), true);
        let mut log = Logbook::new();
        let _ = log.import_adif(source.adif(text));
    }
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 128, ..ProptestConfig::default() })]

    /// Every value a record carries is the value the import holds, however the file spells it,
    /// and the record's date and time are the ones it gave.
    #[test]
    fn prop_adif_import_holds_every_value_the_file_gave((header, records) in a_file()) {
        let text = file_text(header, &records);
        let read = parse_adif(&text);
        prop_assert_eq!(read.len(), records.len(), "one contact per record");
        for (rec, (c, _)) in read.iter().zip(&records) {
            prop_assert_eq!(&rec.call, &c.call);
            let ((y, m, d), (h, mi, s)) = (c.date, c.time);
            prop_assert_eq!(rec.when_unix, unix(y, m, d, h, mi, s));
            prop_assert_eq!(&rec.band, c.band);
            let got = [&rec.name, &rec.qth, &rec.comment, &rec.notes];
            for ((tag, want), got) in TEXT_TAGS.iter().zip(&c.text).zip(got) {
                prop_assert_eq!(got, &held(want), "{}", tag);
            }
            for (name, value) in &c.passthrough {
                let kept = rec.extra.iter().find(|(k, _)| k == name).map(|(_, v)| v);
                prop_assert_eq!(kept, Some(value), "passthrough {}", name);
            }
        }
        // The preview reads the same file as the same records, and notes no damage in it.
        let source = read_file(&text).map_err(TestCaseError::fail)?;
        prop_assert_eq!(source.records.len(), records.len());
        prop_assert!(
            !source.notes.iter().any(|g| g.kind == NoteKind::CutValue),
            "a clean file has no cut value"
        );
    }

    /// A contact read from a file and written back as the operator's own log reads back as the
    /// same contact; and the second write is the first, byte for byte.
    #[test]
    fn prop_adif_own_log_round_trips((header, records) in a_file()) {
        let text = file_text(header, &records);
        for rec in parse_adif(&text) {
            let written = adif_record_own_log(&rec);
            let again = parse_adif(&written);
            prop_assert_eq!(again.len(), 1, "one record written, one read: {:?}", written);
            prop_assert_eq!(&again[0], &rec);
            prop_assert_eq!(adif_record_own_log(&again[0]), written);
        }
    }

    /// A length shorter than its value reads the value's first bytes (ADIF's length is the
    /// field), and a length past the end reads as empty with a note. No other field moves.
    #[test]
    fn prop_adif_a_wrong_length_changes_only_its_own_field(
        fields in prop::collection::vec(
            (a_passthrough_name(), "[a-zA-Z0-9 é漢>:]{1,12}"),
            1..6,
        ),
        which: prop::sample::Index,
        short: prop::sample::Index,
        past_the_end: bool,
    ) {
        // Distinct names, so "the field" is one field.
        let mut seen = std::collections::HashSet::new();
        let fields: Vec<(String, String)> =
            fields.into_iter().filter(|(k, _)| seen.insert(k.clone())).collect();
        let w = which.index(fields.len());
        let mut text = String::from("<CALL:4>W1AW");
        let mut want: Vec<(String, String)> = vec![("CALL".into(), "W1AW".into())];
        for (i, (name, value)) in fields.iter().enumerate() {
            if i == w && past_the_end {
                // The last field of an unended record, claiming more than the text holds.
                continue;
            }
            if i == w {
                let len = short.index(value.len());
                text.push_str(&format!("<{name}:{len}>{value}"));
                want.push((name.clone(), value.get(..len).unwrap_or("").to_string()));
            } else {
                text.push_str(&format!("<{name}:{}>{value}", value.len()));
                want.push((name.clone(), value.clone()));
            }
        }
        if past_the_end {
            let (name, value) = &fields[w];
            text.push_str(&format!("<EOR><CALL:4>K1AB<{name}:{}>{value}", value.len() + 1));
            let got = adif_records(&text);
            prop_assert_eq!(&got.records[0].fields, &want);
            prop_assert_eq!(
                &got.tail.list,
                &vec![("CALL".to_string(), "K1AB".to_string()), (name.clone(), String::new())]
            );
        } else {
            text.push_str("<EOR>");
            let got = adif_records(&text);
            prop_assert_eq!(got.records.len(), 1);
            let (name, value) = &fields[w];
            let len = short.index(value.len());
            if value.is_char_boundary(len) {
                // Skipped text holds no `<`, so nothing after the field is read differently.
                prop_assert_eq!(&got.records[0].fields, &want);
                prop_assert!(got.records[0].cut.is_empty());
            } else {
                // A length ending inside a character: the field reads as empty and is noted.
                let mut cut = want.clone();
                cut.iter_mut().find(|(k, _)| k == name).unwrap().1 = String::new();
                prop_assert_eq!(&got.records[0].fields, &cut);
                prop_assert_eq!(&got.records[0].cut, &vec![name.clone()]);
            }
        }
    }

    /// A valid file damaged any number of ways goes through the whole import without a panic,
    /// and never reads more records than it has `<EOR>` tags.
    #[test]
    fn prop_adif_damaged_files_never_panic(
        (header, records) in a_file(),
        damages in prop::collection::vec(damage(), 1..8),
    ) {
        let text = apply(&file_text(header, &records), &damages);
        import_all(&text);
        let eors = text.to_ascii_uppercase().matches("<EOR>").count();
        prop_assert!(parse_adif(&text).len() <= eors);
    }

    /// Any text at all goes through the whole import without a panic.
    #[test]
    fn prop_adif_any_text_never_panics(
        text in "[\\s\\S]{0,200}|\\PC{0,200}|(<[A-Za-z_]{1,8}(:[0-9]{1,3}(:[A-Za-z])?)?>|[^<]{0,6}){0,30}",
    ) {
        import_all(&text);
        let _ = parse_adif(&text);
    }

    /// An ADX file, valid and then damaged, goes through the whole import without a panic.
    #[test]
    fn prop_adx_damaged_files_never_panic(
        (_, records) in a_file(),
        damages in prop::collection::vec(damage(), 0..8),
        extra in prop::sample::select(vec![
            "", "<![CDATA[x]]>", "&amp;", "&#x10FFFF;", "&#99999999999;", "&bogus;", "<!-- c -->",
            "<RECORD>", "</RECORDS>", "<CALL/>", "<USERDEF FIELDNAME=\"X\">",
        ]),
    ) {
        let mut adx = String::from("<?xml version=\"1.0\"?><ADX><HEADER><ADIF_VER>3.1.4</ADIF_VER></HEADER><RECORDS>");
        for (c, _) in &records {
            adx.push_str("<RECORD>");
            for (k, v) in c.fields() {
                let v = v.replace('&', "&amp;").replace('<', "&lt;");
                adx.push_str(&format!("<{k}>{v}</{k}>{extra}"));
            }
            adx.push_str("</RECORD>");
        }
        adx.push_str("</RECORDS></ADX>");
        let text = apply(&adx, &damages);
        import_all(&text);
        let _ = read(&text, Format::Adx);
    }

    /// A Cabrillo log, valid and then damaged, goes through the whole import without a panic.
    #[test]
    fn prop_cabrillo_damaged_logs_never_panic(
        contest in prop::sample::select(vec!["ARRL-SS-CW", "CQ-WW-CW", "ARRL-FD", "NAQP-CW", "MYSTERY"]),
        lines in prop::collection::vec(
            (
                prop::sample::select(vec!["14025", "7000", "50", "28400", "0", "-1", "99999999999999999999", "1.5"]),
                prop::sample::select(vec!["CW", "PH", "RY", "DG", "FM", "??"]),
                "(19|20)[0-9]{2}-[01][0-9]-[0-3][0-9]",
                "[0-2][0-9][0-5][0-9]",
                prop::collection::vec("[A-Z0-9/]{1,8}", 2..10),
            ),
            0..6,
        ),
        damages in prop::collection::vec(damage(), 0..6),
    ) {
        let mut log = format!("START-OF-LOG: 3.0\nCONTEST: {contest}\nCALLSIGN: W1AW\n");
        for (freq, mode, date, time, rest) in &lines {
            log.push_str(&format!("QSO: {freq} {mode} {date} {time} {}\n", rest.join(" ")));
        }
        log.push_str("END-OF-LOG:\n");
        let text = apply(&log, &damages);
        import_all(&text);
        let _ = read(&text, Format::Cabrillo);
    }
}
