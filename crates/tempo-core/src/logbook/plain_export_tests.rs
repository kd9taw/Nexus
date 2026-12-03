//! The export for another logging program (#600): the operator's ADIF with every
//! application-defined field (`APP_…`) left out, so a program that warns on fields it does not
//! know has nothing to warn about — and the guarantee that adding it changed no other ADIF Nexus
//! writes.
//!
//! The fixture (`tests/fixtures/plain-adif/log.adi`) sets every application-defined field Nexus
//! writes, beside the standard ones; the goldens beside it are what the full export and the
//! service serializers wrote for it before the plain export existed. Regenerate them only on
//! purpose: `NEXUS_BLESS_PLAIN_ADIF=1 cargo test -p tempo-core plain_export`.

use super::*;

const FIXTURE: &str = include_str!("../../tests/fixtures/plain-adif/log.adi");
const GOLDEN_DIR: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/plain-adif");

/// The fixture as a log, each record as the reader takes it.
fn fixture_log() -> Logbook {
    let mut lb = Logbook::default();
    for r in parse_adif(FIXTURE) {
        lb.records.push(r);
    }
    assert_eq!(lb.records.len(), 5, "the fixture parses whole");
    lb
}

/// `got` equals the golden `name`, or — blessing on purpose — becomes it.
fn golden(name: &str, got: &str) {
    let path = format!("{GOLDEN_DIR}/{name}");
    if std::env::var_os("NEXUS_BLESS_PLAIN_ADIF").is_some() {
        std::fs::write(&path, got).unwrap();
        return;
    }
    let want = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"));
    assert_eq!(got, want, "{name} changed");
}

/// Every record of `lb` through `write`, one after another.
fn each(lb: &Logbook, write: impl Fn(&QsoRecord) -> String) -> String {
    lb.records.iter().map(|r| write(r)).collect()
}

/// ★ The full export — the backup that loads back into Nexus — is byte for byte what it was.
#[test]
fn the_full_export_is_unchanged() {
    let lb = fixture_log();
    golden("full-export.golden.adi", &lb.adif());
}

/// ★ What every logbook service, the broadcast sinks, the LoTW batch and the logging programs
/// Nexus hands a contact to are sent is byte for byte what it was.
#[test]
fn every_outbound_serializer_is_unchanged() {
    let lb = fixture_log();
    golden("outbound.golden.adi", &each(&lb, adif_record));
    golden("own-logger.golden.adi", &each(&lb, adif_record_own_logger));
    golden(
        "with-station.golden.adi",
        &each(&lb, |r| adif_record_with_station(r, "KD9TAW", "EN52")),
    );
    golden("own-log.golden.adi", &each(&lb, adif_record_own_log));
}

// ── the plain export ─────────────────────────────────────────────────────────

/// `text`'s fields in order, as `(NAME, value)` — read on each tag's own byte length, the way a
/// reader of the file does, so a value that looks like a tag stays a value. The header and the
/// `<EOR>` marks are not fields.
fn fields(text: &str) -> Vec<(String, String)> {
    let body = match text.find("<EOH>") {
        Some(i) => &text[i + 5..],
        None => text,
    };
    let b = body.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        if b[i] != b'<' {
            i += 1;
            continue;
        }
        let close = i + body[i..].find('>').expect("a tag closes");
        let spec = &body[i + 1..close];
        let Some((name, len)) = spec.split_once(':') else {
            assert!(
                spec.eq_ignore_ascii_case("EOR"),
                "only <EOR> has no length: {spec}"
            );
            i = close + 1;
            continue;
        };
        let len: usize = len.parse().expect("a field length");
        out.push((
            name.to_string(),
            body[close + 1..close + 1 + len].to_string(),
        ));
        i = close + 1 + len;
    }
    out
}

fn is_app(name: &str) -> bool {
    name.to_ascii_uppercase().starts_with("APP_")
}

fn plain_export(lb: &Logbook) -> String {
    let mut e = Export::for_other_logger(ExportKind::Adif {
        from: None,
        to: None,
    });
    for r in &lb.records {
        e.add(r);
    }
    e.finish()
}

/// What the plain record of `r` must hold: the full export's fields in its order, less every
/// `APP_` field and less what a logging program on the operator's own machine is never given (a
/// grid for the map only, [`adif_record_own_logger`]), with `COMMENT` on one line as ADIF's String
/// type has it. The private note stays: the file is the operator's own, for their own logger.
fn expected_plain_fields(r: &QsoRecord) -> Vec<(String, String)> {
    let map_only = callbook::is_map_only_grid(r);
    fields(&adif_record_own_file(r))
        .into_iter()
        .filter(|(k, _)| !(is_app(k) || map_only && k == "GRIDSQUARE"))
        .map(|(k, v)| {
            let v = if k == "COMMENT" {
                one_line(&v).into_owned()
            } else {
                v
            };
            (k, v)
        })
        .collect()
}

/// Seeded records over the fixture's: every APP_ field the fixture carries, plus imported fields
/// of other programs in either case, standard passthrough fields, and values that look like tags.
fn generated_records() -> Vec<QsoRecord> {
    let base = parse_adif(FIXTURE);
    let mut g: u64 = 0x9E37_79B9_7F4A_7C15;
    let mut next = move || {
        g ^= g << 13;
        g ^= g >> 7;
        g ^= g << 17;
        g
    };
    let names = [
        "APP_OTHER_X",
        "app_lower_case",
        "App_Mixed",
        "APP_",
        "MY_ARRL_SECT",
        "CNTY",
        "APPROVED_X",
        "AP",
    ];
    let values = [
        "1",
        "<APP_FAKE:1>x",
        "a > b",
        "",
        "José <EOR>",
        "line\nbreak",
    ];
    let mut out = Vec::new();
    for i in 0..400 {
        let mut r = base[i % base.len()].clone();
        for _ in 0..(next() % 4) {
            let k = names[(next() % names.len() as u64) as usize];
            let v = values[(next() % values.len() as u64) as usize];
            r.extra.push((k.to_string(), v.to_string()));
        }
        if next() % 2 == 0 {
            r.comment = Some(values[(next() % values.len() as u64) as usize].to_string());
        }
        if next() % 3 == 0 {
            r.notes = Some("<APP_NOTE:3>abc".into());
        }
        if next() % 3 == 0 {
            r.name = Some("<NOTES:4>leak".into());
        }
        out.push(r);
    }
    out
}

/// A plain export holds no field whose name starts with `APP_`: the fixture, which sets every one
/// Nexus writes, and 400 generated records.
#[test]
fn a_plain_export_has_no_app_field() {
    let lb = fixture_log();
    let full = fields(&lb.adif());
    assert!(
        full.iter().filter(|(k, _)| is_app(k)).count() >= 20,
        "control: the fixture's full export is full of APP_ fields"
    );
    let plain = plain_export(&lb);
    let app: Vec<_> = fields(&plain)
        .into_iter()
        .filter(|(k, _)| is_app(k))
        .collect();
    assert!(app.is_empty(), "APP_ fields in the plain export: {app:?}");
    for r in generated_records() {
        let got = fields(&adif_record_plain(&r));
        assert!(got.iter().all(|(k, _)| !is_app(k)), "APP_ field in {got:?}");
    }
}

/// Every standard field the full export writes is in the plain one, byte for byte and in the same
/// order, but for the map-only grid and the comment's line breaks; and the plain file holds
/// nothing a logging program on the operator's machine is not already given.
#[test]
fn a_plain_record_is_the_full_records_standard_fields() {
    let lb = fixture_log();
    let mut want: Vec<(String, String)> = Vec::new();
    for r in &lb.records {
        want.extend(expected_plain_fields(r));
    }
    assert_eq!(fields(&plain_export(&lb)), want);
    assert!(
        want.iter().any(|(k, v)| k == "COMMENT" && v == "two lines")
            && want.iter().any(|(k, _)| k == "EQSL_QSL_SENT")
            && want.iter().any(|(k, _)| k == "BAND_RX")
            && want.iter().any(|(k, _)| k == "CONTEST_ID"),
        "control: the fixture exercises the standard fields"
    );
    for r in generated_records() {
        let got = fields(&adif_record_plain(&r));
        assert_eq!(got, expected_plain_fields(&r));
        // On its own terms: nothing in the plain record that the record a logging program on the
        // operator's machine is handed lacks (its COMMENT read on one line).
        let own_logger: Vec<_> = fields(&adif_record_own_logger(&r))
            .into_iter()
            .map(|(k, v)| {
                let v = if k == "COMMENT" {
                    one_line(&v).into_owned()
                } else {
                    v
                };
                (k, v)
            })
            .collect();
        assert!(
            got.iter().all(|f| own_logger.contains(f)),
            "{got:?} ⊄ {own_logger:?}"
        );
        if let Some(n) = &r.notes {
            assert!(
                got.contains(&("NOTES".to_string(), n.clone())),
                "the private note is in the plain record: {got:?}"
            );
        }
    }
}

/// The file is the operator's own, for a logging program on their own machine, so it follows
/// that audience's rule ([`Audience::OwnFile`], [`adif_record_own_logger`]): the fixture's private
/// note goes, exactly as the full export writes it; its grid for the map only, in the full export
/// too, does not.
#[test]
fn a_plain_export_keeps_the_private_note_and_not_the_map_only_grid() {
    let lb = fixture_log();
    let full = fields(&lb.adif());
    let note = full
        .iter()
        .find(|(k, _)| k == "NOTES")
        .expect("control: the fixture has a private note")
        .clone();
    assert!(
        full.iter().any(|(k, v)| k == "GRIDSQUARE" && v == "FN03ab"),
        "control: the full export writes the map-only grid"
    );
    let plain = fields(&plain_export(&lb));
    assert!(plain.contains(&note), "the private note: {plain:?}");
    assert!(
        !plain.iter().any(|(_, v)| v == "FN03ab"),
        "the map-only grid: {plain:?}"
    );
}

/// The header is the same standard one, and every export kind honours the choice.
#[test]
fn every_adif_export_kind_can_be_plain() {
    let lb = fixture_log();
    let ids: std::collections::HashSet<RecordId> = lb.records.iter().filter_map(|r| r.id).collect();
    let kinds = [
        ExportKind::Adif {
            from: None,
            to: None,
        },
        ExportKind::Selected(ids),
        ExportKind::Operator("KD9TAW".into()),
        ExportKind::Activation {
            reference: "US-1234".into(),
            day_start_unix: 1_793_577_600,
            callsign: None,
        },
    ];
    for kind in kinds {
        let mut e = Export::for_other_logger(kind.clone());
        for r in &lb.records {
            e.add(r);
        }
        let text = e.finish();
        assert!(text.starts_with(&adif_header()), "{kind:?}");
        assert!(
            text.contains("<EOR>"),
            "{kind:?}: control, the kind holds a contact"
        );
        assert!(fields(&text).iter().all(|(k, _)| !is_app(k)), "{kind:?}");
    }
}

/// A plain export loaded back into the log it came from adds no contact: with no
/// `APP_NEXUS_ID` to go by, the import matches each one by call, band, mode and time, as it does
/// any other logger's file. And it changes none of them.
#[test]
fn a_plain_export_reimported_adds_nothing() {
    let mut lb = fixture_log();
    let before = lb.adif();
    let plain = plain_export(&lb);
    let (added, dupes, changed) = lb.import_adif(&plain);
    assert!(added.is_empty(), "duplicated: {added:?}");
    assert_eq!(dupes, 5);
    assert_eq!(changed, 0);
    assert_eq!(
        lb.adif(),
        before,
        "a re-import of the plain file changed the log"
    );
}
