//! What Report a problem guarantees, one test for each guarantee. Every value here
//! is invented: test calls in the repo's fixture style, an account `qzxacct`, a computer
//! `QZXHOST-PC`, documentation addresses (203.0.113.0/24, 2001:db8::/32) and example.org hosts.

use super::*;
use serde_json::Value;
use std::sync::atomic::AtomicBool;
use tempo_core::applog::is_sensitive_name;

const HOME: &str = "/home/qzxacct";

fn identity() -> Identity {
    Identity {
        home: Some(HOME.into()),
        account: Some("qzxacct".into()),
        computer: Some("QZXHOST-PC".into()),
        mycall: Some("K1ABC".into()),
        secrets: vec!["clubKEYqzx1234".into(), "cloudKEYqzx5678".into()],
        keep: keep_list(),
        devices: Vec::new(),
    }
}

fn scrub(line: &str) -> (String, Removed) {
    let id = identity();
    let mut s = Scrubber::new(&id, false);
    let out = s.scrub(line);
    (out, s.removed)
}

/// A folder of this test's own, removed at the end.
struct Folder(PathBuf);
impl Folder {
    fn new(test: &str) -> Self {
        let dir = std::env::temp_dir().join(format!(
            "nexus-report-{test}-{}-{}",
            std::process::id(),
            NEXT_ID.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        Folder(dir)
    }
}
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// The disk, with every path the report opens written down, and a check run at each open.
#[derive(Default)]
struct Recording {
    opened: Mutex<Vec<PathBuf>>,
    at_each_open: Option<Box<dyn Fn() + Send + Sync>>,
}
impl Files for Recording {
    fn read_tail(&self, path: &Path, cap: u64) -> std::io::Result<(Vec<u8>, u64)> {
        self.opened.lock().unwrap().push(path.to_path_buf());
        if let Some(f) = &self.at_each_open {
            f();
        }
        Disk.read_tail(path, cap)
    }
    fn modified(&self, path: &Path) -> Option<SystemTime> {
        self.opened.lock().unwrap().push(path.to_path_buf());
        if let Some(f) = &self.at_each_open {
            f();
        }
        Disk.modified(path)
    }
}

fn paths_in(dir: &Path) -> Paths {
    Paths {
        diag_log: dir.join("nexus-diag.log"),
        diag_log_prev: dir.join("nexus-diag.1.log"),
        crash_files: vec![dir.join("nexus-crash.txt")],
        os_files: vec![dir.join("os-release")],
        host_file: None,
    }
}

fn facts() -> Facts {
    Facts {
        version: "1.26.0-beta.3".into(),
        os: "linux",
        arch: "x86_64",
        package: "other",
        drives_another_station: false,
        made_unix: 1_796_247_600, // 2026-12-02 21:40Z
        os_version: None,
        home: Some(HOME.into()),
        account: Some("qzxacct".into()),
        computer: Some("QZXHOST-PC".into()),
    }
}

fn all_on() -> ReportOptions {
    ReportOptions {
        summary: true,
        crash: true,
        log_recent: true,
        log_full: true,
        settings: true,
        audio_devices: true,
        include_my_callsign: true,
    }
}

const SESSION_A: &str =
    "2026-12-01 18:00:00Z  INFO   startup: Nexus 1.26.0-beta.3 starting on linux (x86_64)\n\
2026-12-01 18:00:01Z  INFO   cat: opened rig at 192.168.1.20:4532\n\
2026-12-01 19:00:00Z  INFO   startup: clean shutdown";
const SESSION_B: &str = "2026-12-02 21:12:03Z  INFO   startup: Nexus 1.26.0-beta.3 starting on linux (x86_64)\n\
2026-12-02 21:12:04Z  INFO   startup: settings loaded from /home/qzxacct/.config/tempo/settings.json (1 radio(s) configured)";

fn settings_with_radio() -> Settings {
    let mut s = Settings {
        mycall: "K1ABC".into(),
        ..Settings::default()
    };
    s.radios.push(RadioProfile {
        id: 1,
        rig_model: 3073,
        ..RadioProfile::default()
    });
    s.active_radio = 1;
    s
}

// ── 1. The canary ────────────────────────────────────────────────────────────────────────────

/// Every string leaf of `v` with its JSON pointer.
fn string_leaves(v: &Value, at: String, out: &mut Vec<(String, String)>) {
    match v {
        Value::String(s) => out.push((at, s.clone())),
        Value::Array(a) => {
            for (i, x) in a.iter().enumerate() {
                string_leaves(x, format!("{at}/{i}"), out);
            }
        }
        Value::Object(o) => {
            for (k, x) in o {
                string_leaves(x, format!("{at}/{k}"), out);
            }
        }
        _ => {}
    }
}

/// Leaves a marker could go into that hold no string yet: nulls, empty arrays and empty maps.
fn empty_leaves(v: &Value, at: String, out: &mut Vec<(String, Value)>) {
    match v {
        Value::Null => out.push((at, Value::Null)),
        Value::Array(a) if a.is_empty() => out.push((at, Value::Array(vec![]))),
        Value::Object(o) if o.is_empty() => out.push((at, Value::Object(Default::default()))),
        Value::Array(a) => {
            for (i, x) in a.iter().enumerate() {
                empty_leaves(x, format!("{at}/{i}"), out);
            }
        }
        Value::Object(o) => {
            for (k, x) in o {
                empty_leaves(x, format!("{at}/{k}"), out);
            }
        }
        _ => {}
    }
}

/// Fields the saved form leaves out while they are empty (`skip_serializing_if`), so a walk of
/// the serialized value cannot see them: put back, empty, for the walk to fill. Held to the
/// source by `every_field_left_out_when_empty_is_seeded`.
const LEFT_OUT_WHEN_EMPTY: &[(&str, &str)] = &[
    ("/cloudlogKey", "\"\""),
    ("/activeStationProfile", "\"\""),
    ("/stationProfiles", "[]"),
    ("/logbookFilters", "[]"),
    ("/logbookColumns", "{}"),
    ("/logbookColumns/order", "[]"),
    ("/portIdentities", "{}"),
    ("/voiceEsmRoles", "{}"),
    ("/macros/rttyEsmRoles", "{}"),
];

fn seed_left_out_fields(v: &mut Value) {
    for (at, empty) in LEFT_OUT_WHEN_EMPTY {
        let (parent, key) = at.rsplit_once('/').unwrap();
        let Some(Value::Object(o)) = v.pointer_mut(if parent.is_empty() { "" } else { parent })
        else {
            continue;
        };
        o.entry(key.to_string())
            .or_insert_with(|| serde_json::from_str(empty).unwrap());
    }
}

/// Every `skip_serializing_if` in the settings module, counted: a new one is a field the canary's
/// walk cannot see while it is empty, so it fails here until it is seeded above (or shown to hold
/// no text) and this count is moved with it.
#[test]
fn every_field_left_out_when_empty_is_seeded() {
    let src = include_str!("../../../crates/tempo-app/src/settings.rs");
    let n = src.matches("skip_serializing_if = \"").count();
    assert_eq!(
        n, 20,
        "a field left out of settings.json while empty was added or removed: seed it in \
         LEFT_OUT_WHEN_EMPTY if it can hold text, then move this count"
    );
}

fn settles(v: &Value) -> bool {
    serde_json::from_value::<Settings>(v.clone()).is_ok()
}

/// A Settings whose every string, anywhere, is a unique marker: strings set one at a time (kept
/// when the file still loads), and empty places — nulls, empty lists, empty maps — filled with a
/// string, a list of one, or a default entry, then given markers in turn. A field added later is
/// covered by this walk without anyone listing it.
fn canary_settings() -> Settings {
    let mut v = serde_json::to_value(settings_with_radio()).unwrap();
    seed_left_out_fields(&mut v);
    let mut n = 0usize;
    let mut marker = || {
        n += 1;
        format!("qzxm{n}q")
    };
    for _ in 0..3 {
        let mut empties = Vec::new();
        empty_leaves(&v, String::new(), &mut empties);
        for (at, was) in empties {
            if at == "/unknown" {
                continue;
            }
            let candidates: Vec<Value> = match &was {
                Value::Null => vec![Value::String(marker())],
                Value::Array(_) => vec![
                    Value::Array(vec![Value::String(marker())]),
                    Value::Array(vec![Value::Object(Default::default())]),
                ],
                _ => {
                    let mut m = serde_json::Map::new();
                    m.insert(marker(), Value::String(marker()));
                    let mut l = serde_json::Map::new();
                    l.insert(marker(), Value::Array(vec![Value::String(marker())]));
                    vec![Value::Object(m), Value::Object(l)]
                }
            };
            for c in candidates {
                *v.pointer_mut(&at).unwrap() = c;
                if settles(&v) {
                    break;
                }
                *v.pointer_mut(&at).unwrap() = was.clone();
            }
        }
        // Round-trip so new entries carry their defaults, then mark every string.
        v = serde_json::to_value(serde_json::from_value::<Settings>(v).unwrap()).unwrap();
        seed_left_out_fields(&mut v);
        let mut leaves = Vec::new();
        string_leaves(&v, String::new(), &mut leaves);
        for (at, was) in leaves {
            if was.starts_with("qzxm") {
                continue;
            }
            *v.pointer_mut(&at).unwrap() = Value::String(marker());
            if !settles(&v) {
                *v.pointer_mut(&at).unwrap() = Value::String(was);
            }
        }
    }
    serde_json::from_value(v).unwrap()
}

/// The fields whose text the report shows as it is, and only when its own tick-box is on.
fn shown_plainly(pointer: &str) -> bool {
    pointer == "/audioIn"
        || pointer == "/audioOut"
        || (pointer.starts_with("/radios/")
            && (pointer.ends_with("/audioIn") || pointer.ends_with("/audioOut")))
}

/// ⭐ THE CANARY. Every string in Settings set to its own marker, every tick-box on: no marker in
/// what the window gets except those of the fields shown plainly.
#[test]
fn the_canary_no_settings_text_reaches_the_report_but_the_allowed() {
    let s = canary_settings();
    let mut planted = Vec::new();
    string_leaves(
        &serde_json::to_value(&s).unwrap(),
        String::new(),
        &mut planted,
    );
    planted.retain(|(_, v)| v.contains("qzxm"));
    // Premises: the walk reached the fields that matter, nested ones included.
    let names: Vec<&str> = planted.iter().map(|(p, _)| p.as_str()).collect();
    for must in [
        "/mycall",
        "/clublogApiKey",
        "/cloudlogKey",
        "/icomLanUser",
        "/cloudlogUrl",
        "/radios/0/name",
        "/radios/0/rigAddr",
        "/radios/0/serialPort",
        "/radios/0/rigModelName",
        "/audioIn",
    ] {
        assert!(names.contains(&must), "the canary did not reach {must}");
    }
    assert!(
        planted.len() > 150,
        "only {} markers planted",
        planted.len()
    );

    let dir = Folder::new("canary");
    let paths = paths_in(&dir.0);
    let snapshot = Snapshot {
        settings: Some(s),
        transmitting: Some(false),
    };
    let mut g = gather(&Disk, &paths, facts(), snapshot, UiContext::default());
    g.load_full_log(&Disk);
    let report = render(&g, &all_on());
    let everything = serde_json::to_string(&report).unwrap();
    // Positive control: a field shown plainly does come through, so the search can find one.
    let audio = planted.iter().find(|(p, _)| p == "/audioIn").unwrap();
    assert!(
        everything.contains(&audio.1),
        "control: the audio device is shown"
    );
    let leaked: Vec<&String> = planted
        .iter()
        .filter(|(p, v)| !shown_plainly(p) && contains_marker(&everything, v))
        .map(|(p, _)| p)
        .collect();
    assert!(leaked.is_empty(), "settings text in the report: {leaked:?}");
}

/// A marker as a whole word (so `qzxm1q` is not found inside `qzxm12q`).
fn contains_marker(hay: &str, marker: &str) -> bool {
    hay.match_indices(marker).any(|(i, _)| {
        !hay[i + marker.len()..]
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_alphanumeric())
            && !hay[..i]
                .chars()
                .next_back()
                .is_some_and(|c| c.is_ascii_alphanumeric())
    })
}

// ── 2, 3. The allow-list ─────────────────────────────────────────────────────────────────────

/// No allow-listed field's name ends in one of the log module's sensitive endings.
#[test]
fn no_allow_listed_field_is_named_like_a_credential() {
    // Control: the check bites.
    for named in [
        "clublogApiKey",
        "cloudlogKey",
        "lotwPassword",
        "icom_lan_pass",
        "authToken",
    ] {
        assert!(is_sensitive_name(named), "control: {named}");
    }
    let fields = SETTINGS_ROWS
        .iter()
        .map(|r| r.1)
        .chain(RADIO_ROWS.iter().map(|r| r.1));
    for field in fields {
        assert!(
            !is_sensitive_name(field),
            "{field} is named like a credential"
        );
    }
}

/// Every allow-listed row shows a switch, a number or a fixed word — never the text it
/// was given. Each row's field is real (a renamed field cannot leave a stale row behind), and a
/// free-text field read through [`word`] can only answer a word written in this module.
#[test]
fn the_allow_list_shows_only_switches_numbers_and_fixed_words() {
    let s = canary_settings();
    // `experienceLevel` is left out while unset; set it so its row's field is seen.
    let v = serde_json::to_value(Settings {
        experience_level: Some(ExperienceLevel::Experienced),
        ..s.clone()
    })
    .unwrap();
    let r = &s.radios[0];
    let rv = serde_json::to_value(r).unwrap();
    let shape = |out: &str| -> bool {
        out == "yes"
            || out == "no"
            || out.parse::<f64>().is_ok()
            || (!out.is_empty()
                && out.len() <= 24
                && out
                    .chars()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
                && !out.contains("qzxm"))
    };
    for row in SETTINGS_ROWS {
        assert!(v.get(row.1).is_some(), "{} names no Settings field", row.1);
        let out = row_value(row, &s);
        assert!(shape(&out), "{} shows {out:?}", row.0);
    }
    for row in RADIO_ROWS {
        assert!(rv.get(row.1).is_some(), "{} names no radio field", row.1);
        let out = row_value(row, r);
        assert!(shape(&out), "radio {} shows {out:?}", row.0);
    }
    // `word` answers from its list, never its input.
    assert_eq!(word("qzxm1q", &["cat", "vox"]), Safe::Word("other"));
    assert_eq!(word(" CAT ", &["cat", "vox"]), Safe::Word("cat"));
    assert_eq!(word("", &["cat"]), Safe::Word("blank"));
    // The keys are unique, so no row hides another.
    let mut keys: Vec<&str> = SETTINGS_ROWS.iter().map(|r| r.0).collect();
    keys.sort_unstable();
    keys.dedup();
    assert_eq!(keys.len(), SETTINGS_ROWS.len());
}

/// A serial port shows as a known name and a number, or a fixed word: never the name it was given,
/// which on Linux and a mac can carry the device's own serial number.
#[test]
fn a_port_shows_only_its_number_or_a_fixed_word() {
    for (given, shown) in [
        ("COM3", "COM3"),
        (" com12 ", "COM12"),
        (r"\\.\COM7", "COM7"),
        ("/dev/ttyUSB0", "/dev/ttyUSB0"),
        ("/dev/ttyACM1", "/dev/ttyACM1"),
        ("", "blank"),
        (
            "/dev/serial/by-id/usb-Example_Radio_QZX0042-if01-port0",
            "by-id",
        ),
        ("/dev/cu.usbserial-QZX0042", "other"),
        ("/home/qzxacct/vport1", "other"),
        ("COM", "other"),
        ("COM3 K1ABC", "other"),
        ("COM20221", "other"),
    ] {
        assert_eq!(port(given).show(), shown, "{given:?}");
    }
}

/// #492: the report says how RTTY is keyed, for FSK and for AFSK, with no box to tick: the method,
/// the FSK port and line, Reverse, the PTT beside it, and whether the FSK port is PTT's or CAT's.
#[test]
fn the_summary_says_how_rtty_is_keyed() {
    let shown = |change: &dyn Fn(&mut Settings)| -> Vec<String> {
        let dir = Folder::new("rtty");
        let mut s = settings_with_radio();
        s.serial_port = "COM4".into();
        change(&mut s);
        let snapshot = Snapshot {
            settings: Some(s),
            transmitting: Some(false),
        };
        let paths = paths_in(&dir.0);
        let g = gather(&Disk, &paths, facts(), snapshot, UiContext::default());
        render(&g, &ReportOptions::default())
            .text
            .lines()
            .filter(|l| l.starts_with("rtty-"))
            .map(str::to_string)
            .collect()
    };
    // The two-port radio: FSK on DTR and PTT on RTS of one port, CAT on the other.
    assert_eq!(
        shown(&|s| {
            s.rtty_backend = "fsk".into();
            s.rtty_fsk_port = "COM3".into();
            s.rtty_fsk_line = "dtr".into();
            s.rtty_reverse = true;
            s.ptt_method = "rts".into();
            s.ptt_serial_port = "com3".into();
        }),
        [
            "rtty-keying: fsk fsk-port=COM3 fsk-line=dtr reverse=yes",
            "rtty-ptt: rts port=COM3 line=rts",
            "rtty-fsk-port-is-also: ptt-port=yes cat-port=no",
        ]
    );
    // CAT PTT has no port or line, whatever an earlier choice left in the PTT port.
    assert_eq!(
        shown(&|s| {
            s.rtty_backend = "fsk".into();
            s.rtty_fsk_port = "COM3".into();
            s.rtty_fsk_line = "rts".into();
            s.ptt_method = "cat".into();
            s.ptt_serial_port = "COM3".into();
        }),
        [
            "rtty-keying: fsk fsk-port=COM3 fsk-line=rts reverse=no",
            "rtty-ptt: cat port=not-used line=not-used",
            "rtty-fsk-port-is-also: ptt-port=no cat-port=no",
        ]
    );
    // Both ports blank: each is the CAT port, so each is the other.
    assert_eq!(
        shown(&|s| {
            s.rtty_backend = "fsk".into();
            s.ptt_method = "dtr".into();
        }),
        [
            "rtty-keying: fsk fsk-port=blank fsk-line=dtr reverse=no",
            "rtty-ptt: dtr port=blank line=dtr",
            "rtty-fsk-port-is-also: ptt-port=yes cat-port=yes",
        ]
    );
    // AFSK: the same lines, with what is saved.
    assert_eq!(
        shown(&|s| {
            s.rtty_backend = "afsk".into();
            s.rtty_fsk_port = "/dev/serial/by-id/usb-Example_Radio_QZX0042-if01".into();
            s.ptt_method = "vox".into();
        }),
        [
            "rtty-keying: afsk fsk-port=by-id fsk-line=dtr reverse=no",
            "rtty-ptt: vox port=not-used line=not-used",
            "rtty-fsk-port-is-also: ptt-port=no cat-port=no",
        ]
    );
}

// ── 4–8. The scrub rules, table-driven ───────────────────────────────────────────────────────

/// Each credential shape, and the literal ClubLog and Cloudlog keys, come out masked.
#[test]
fn credential_shapes_and_the_settings_secrets_never_survive() {
    let cases: &[(&str, &str)] = &[
        ("upload: api_key=abc123SECRET&call=x", "abc123SECRET"),
        (
            "http: Authorization: Bearer eyJhbGciSECRET",
            "eyJhbGciSECRET",
        ),
        ("http: Bearer eyJhbGciSECRET2 sent", "eyJhbGciSECRET2"),
        (
            "cluster: telnet://qzxop:hunter2SECRET@node.example.org:7300",
            "hunter2SECRET",
        ),
        ("qrz: password: 'pw SECRET in quotes'", "SECRET in quotes"),
        (
            "clublog: posted with clubKEYqzx1234 in the body",
            "clubKEYqzx1234",
        ),
        ("cloudlog: key was cloudKEYqzx5678.", "cloudKEYqzx5678"),
    ];
    for (line, secret) in cases {
        let (out, removed) = scrub(line);
        assert!(!out.contains(secret), "{line:?} -> {out:?}");
        assert!(removed.credentials >= 1, "{line:?} counted nothing");
    }
    // Control: an ordinary key word is left alone.
    let (out, removed) = scrub("cw: cw_key_port=COM3 lowpass 3000");
    assert_eq!(out, "cw: cw_key_port=COM3 lowpass 3000");
    assert_eq!(removed.credentials, 0);
}

/// The home folder and the account name, in each system's path shape and as a bare
/// word, and the computer's name, never appear.
#[test]
fn home_folder_account_and_computer_name_never_appear() {
    let cases: &[(&str, &str)] = &[
        (
            "settings loaded from /home/qzxacct/.config/tempo/settings.json",
            "settings loaded from ~/.config/tempo/settings.json",
        ),
        (
            "settings loaded from C:\\Users\\qzxacct\\AppData\\Roaming\\tempo\\settings.json",
            "settings loaded from ~\\AppData\\Roaming\\tempo\\settings.json",
        ),
        (
            "json: \"C:\\\\Users\\\\qzxacct\\\\AppData\"",
            "json: \"~\\\\AppData\"",
        ),
        (
            "open /Users/qzxacct/Library/Application Support/Nexus",
            "open ~/Library/Application Support/Nexus",
        ),
        ("wsl /mnt/c/Users/qzxacct/Downloads", "wsl ~/Downloads"),
        ("logs in D:\\qzxacct\\logs", "logs in D:\\<user>\\logs"),
        ("signed in as QzxAcct today", "signed in as <user> today"),
        ("peer QZXHOST-PC answered", "peer <computer> answered"),
        // Whatever computer wrote the line: another account's home is still a home.
        (
            "old line from /home/someoneelse/x and C:\\Users\\Jane Doe\\AppData",
            "old line from ~/x and ~\\AppData",
        ),
    ];
    for (line, want) in cases {
        let (out, removed) = scrub(line);
        assert_eq!(&out, want, "{line:?}");
        assert!(removed.user_paths >= 1, "{line:?}");
        for gone in ["qzxacct", "QzxAcct", "QZXHOST", "someoneelse", "Jane Doe"] {
            assert!(!out.contains(gone), "{gone} in {out:?}");
        }
    }
    // An account name with a space: the whole name, and each part where a line split it.
    let spaced = Identity {
        home: Some("C:\\Users\\Qzxjane Qzxdoe".into()),
        account: Some("Qzxjane Qzxdoe".into()),
        ..identity()
    };
    let mut s = Scrubber::new(&spaced, false);
    let out = s.scrub("signed in as Qzxjane Qzxdoe\nby qzxjane at D:\\Qzxdoe\\logs");
    assert_eq!(out, "signed in as <user>\nby <user> at D:\\<user>\\logs");
    assert_eq!(s.removed.user_paths, 3);
}

/// With "Include my callsign" off the configured call appears in none of its forms;
/// on, it appears and other calls still do not.
#[test]
fn my_callsign_is_masked_in_every_form_unless_ticked_in() {
    let id = identity();
    let lines = "tx: CQ K1ABC FN31\nqso: K1ABC/P worked\naprs: K1ABC-9 beacon\nqso: PJ4/K1ABC portable\nurl: qrz.com/db/k1abc\nqso: W1AW de K1ABC";
    let mut off = Scrubber::new(&id, false);
    let out = off.scrub(lines);
    assert!(!out.to_ascii_uppercase().contains("K1ABC"), "{out}");
    assert_eq!(out.matches("<MYCALL>").count(), 6, "{out}");
    assert_eq!(off.removed.my_callsign, 6);
    assert!(
        out.contains("qso: <MYCALL> worked"),
        "the /P went with it: {out}"
    );
    assert!(
        out.contains("aprs: <MYCALL> beacon"),
        "the -9 went with it: {out}"
    );
    assert!(
        out.contains("qso: <MYCALL> portable"),
        "the prefix went with it: {out}"
    );

    let mut on = Scrubber::new(&id, true);
    let out = on.scrub(lines);
    assert!(
        out.contains("K1ABC/P") && out.contains("PJ4/K1ABC") && out.contains("K1ABC-9"),
        "{out}"
    );
    assert_eq!(on.removed.my_callsign, 0);
    assert!(!out.contains("W1AW"), "another call is still masked: {out}");
}

/// Two other calls get two numbers and each keeps its own; mode and rig names that
/// look like calls are left alone.
#[test]
fn other_calls_are_numbered_and_the_keep_list_is_not_masked() {
    let id = identity();
    let mut s = Scrubber::new(&id, false);
    let out = s.scrub(
        "rx: CQ W1AW FN31\nrx: KD9XYZ W1AW EN52\nrx: W1AW/4 VK2ABC 9A1A 3DA0AB\nqso: W1AW logged",
    );
    assert_eq!(
        out,
        "rx: CQ <CALL-1> FN31\nrx: <CALL-2> <CALL-1> EN52\nrx: <CALL-1> <CALL-3> <CALL-4> <CALL-5>\nqso: <CALL-1> logged"
    );
    assert_eq!(s.removed.other_callsigns, 8);
    for kept in [
        "mode JT65A and Q65B and FST4W and JT9H",
        "rig Elecraft K3S, Icom IC-7300, Yaesu FT-991A, Kenwood TS-590SG",
        "audio S16LE 48000",
        "modes FT8 FT4 JS8 MSK144 PSK31 RR73 73 CQ",
        "arch x86_64 COM3 UTF16LE",
    ] {
        let (out, removed) = scrub(kept);
        assert_eq!(out, kept, "masked something that is not a call");
        assert_eq!(removed.other_callsigns, 0);
    }
}

/// Grids cut to 4, coordinates removed, public addresses and host names masked, the
/// loopback and home-network ones kept.
#[test]
fn location_and_addresses_are_cut_or_masked_and_local_ones_kept() {
    let cases: &[(&str, &str)] = &[
        ("grid FN31pr set", "grid FN31 set"),
        ("grid FN31PR12 set", "grid FN31 set"),
        ("grid fn31pr12ab", "grid fn31"),
        ("grid FN31 stays", "grid FN31 stays"),
        ("gps 41.7140, -72.7270 fix", "gps <position removed> fix"),
        ("gps 41.714 N 72.727 W", "gps <position removed>"),
        (
            "aprs lat=41.71 lon=-72.72",
            "aprs lat=<position removed> lon=<position removed>",
        ),
        (
            "cluster 203.0.113.5:7300 refused",
            "cluster <address>:7300 refused",
        ),
        ("v6 2001:db8::1 up", "v6 <address> up"),
        ("node dxc.example.org:7300", "node <address>:7300"),
        (
            "url https://node.example.net/path",
            "url https://<address>/path",
        ),
        (
            "rig 127.0.0.1:4532 and 192.168.1.20 and 10.0.0.9 and ::1",
            "rig 127.0.0.1:4532 and 192.168.1.20 and 10.0.0.9 and ::1",
        ),
        ("nic aa:bb:cc:dd:ee:ff", "nic <mac>"),
        ("mail qzx.op@example.org sent", "mail <email> sent"),
        // Not addresses: files, versions, times, Rust paths.
        (
            "wrote nexus-diag.log and engine.rs:8864 at 21:12:03 v1.26.0 tempo_app::engine",
            "wrote nexus-diag.log and engine.rs:8864 at 21:12:03 v1.26.0 tempo_app::engine",
        ),
        ("freq 14.074 offset 1500.0", "freq 14.074 offset 1500.0"),
    ];
    for (line, want) in cases {
        let (out, _) = scrub(line);
        assert_eq!(&out, want, "{line:?}");
    }
}

// ── 9. Every section through the one scrubber ────────────────────────────────────────────────

/// A marker planted in every section's source comes out of none of them: a section
/// rendered without the scrubber fails here. The Settings section has no text source to plant in
/// (its rows can only show a [`Safe`]; promises 1 and 3), so it is the one listed exception.
#[test]
fn every_section_passes_through_the_one_scrubber() {
    let dir = Folder::new("sections");
    let paths = paths_in(&dir.0);
    let planted = "/home/qzxacct/marker";
    std::fs::write(
        &paths.diag_log,
        format!(
            "{SESSION_A}\n{SESSION_B}\n2026-12-02 21:13:00Z  ERROR  panic: at {planted}/x.rs:1: boom\n"
        ),
    )
    .unwrap();
    std::fs::write(
        &paths.crash_files[0],
        format!("module {planted}\\nexus.exe\n"),
    )
    .unwrap();
    let mut s = settings_with_radio();
    s.audio_in = format!("Mic at {planted}");
    s.audio_out = format!("Out at {planted}");
    let mut f = facts();
    f.os_version = Some(format!("Linux {planted}"));
    let ui = UiContext {
        screen: format!("Operate {planted}"),
        ui_error: Some(UiError {
            message: format!("TypeError at {planted}"),
            component_stack: format!("in Pane ({planted}/Pane.tsx)"),
        }),
        ..UiContext::default()
    };
    let snapshot = Snapshot {
        settings: Some(s),
        transmitting: Some(false),
    };
    let mut g = gather(&Disk, &paths, f, snapshot, ui);
    g.load_full_log(&Disk);
    let o = all_on();
    let raw = raw_sections(&g, &o);
    assert_eq!(raw.len(), SectionId::ALL.len());
    for (id, text) in &raw {
        if *id == SectionId::Settings {
            continue;
        }
        let t = text.as_ref().expect("read");
        assert!(
            t.contains("qzxacct"),
            "premise: {id:?}'s source carries the marker"
        );
    }
    for o in [
        all_on(),
        ReportOptions {
            log_full: false,
            ..all_on()
        },
    ] {
        let report = render(&g, &o);
        assert!(!report.text.contains("qzxacct"), "{}", report.text);
        for v in &report.sections {
            if let Some(t) = &v.text {
                assert!(!t.contains("qzxacct"), "{:?}", v.id);
            }
        }
        assert!(report.removed.user_paths >= 7, "{:?}", report.removed);
    }
}

// ── 10. Only the listed files ────────────────────────────────────────────────────────────────

/// With a logbook, ALL.TXT and recordings full of markers in the data folder, none
/// is opened and none of their text appears; every path opened is one [`Paths`] lists.
#[test]
fn opens_only_the_listed_files() {
    let dir = Folder::new("only");
    let d = &dir.0;
    std::fs::write(d.join("log.adi"), "<call:6>QZXLOGBOOK <eor>").unwrap();
    std::fs::write(d.join("ALL.TXT"), "QZXALLTXT decode").unwrap();
    std::fs::write(d.join("settings.json"), "{\"mycall\":\"QZXSETTINGSFILE\"}").unwrap();
    std::fs::create_dir_all(d.join("recordings")).unwrap();
    std::fs::write(d.join("recordings").join("a.wav"), "QZXRECORDING").unwrap();
    std::fs::write(
        d.join("nexus-diag.log"),
        format!("{SESSION_A}\n{SESSION_B}\n"),
    )
    .unwrap();
    let paths = Paths::for_data_dir(d);
    let files = Recording::default();
    let snapshot = Snapshot {
        settings: Some(settings_with_radio()),
        transmitting: Some(false),
    };
    let mut g = gather(&files, &paths, facts(), snapshot, UiContext::default());
    g.load_full_log(&files);
    let report = render(&g, &all_on());
    let opened = files.opened.lock().unwrap().clone();
    let allowed = paths.all();
    assert!(
        opened.contains(&d.join("nexus-diag.log")),
        "control: the diagnostic log was read"
    );
    for p in &opened {
        assert!(
            allowed.contains(&p.as_path()),
            "opened a file not on the list: {p:?}"
        );
    }
    for marker in ["QZXLOGBOOK", "QZXALLTXT", "QZXSETTINGSFILE", "QZXRECORDING"] {
        assert!(!report.text.contains(marker), "{marker}");
    }
    // The list itself, pinned: two logs, the crash file (Windows), the OS file, the host file.
    for p in &allowed {
        let name = p.file_name().unwrap().to_string_lossy();
        assert!(
            [
                "nexus-diag.log",
                "nexus-diag.1.log",
                "nexus-crash.txt",
                "os-release",
                "SystemVersion.plist",
                "hostname"
            ]
            .contains(&name.as_ref()),
            "{p:?}"
        );
    }
}

// ── 11. The counts are the replacements ──────────────────────────────────────────────────────

/// Each kind's count equals the replacements made: known input, known counts, and
/// for the kinds with their own placeholder, the placeholders the output gained.
#[test]
fn removed_counts_equal_the_replacements_made() {
    let id = identity();
    let mut s = Scrubber::new(&id, false);
    let input = "a K1ABC b K1ABC/P\n\
                 c W1AW d VK2ABC e W1AW\n\
                 f /home/qzxacct/x g C:\\Users\\qzxacct\\y h QZXHOST-PC\n\
                 i FN31pr j EN52ab k FN31\n\
                 l 41.7140, -72.7270\n\
                 m api_key=zz n clubKEYqzx1234\n\
                 o qzx@example.org\n\
                 p 203.0.113.9 q dxc.example.org r 192.168.1.2\n\
                 s aa:bb:cc:dd:ee:ff\n\
                 2026-12-02 21:20:00Z  INFO   js8: to me: QZXWORDS FOR ME";
    let out = s.scrub(input);
    let want = Removed {
        my_callsign: 2,
        other_callsigns: 3,
        user_paths: 3,
        grid_shortened: 2,
        coordinates: 1,
        credentials: 2,
        email_addresses: 1,
        network_addresses: 2,
        hardware_addresses: 1,
        messages: 1,
    };
    assert_eq!(s.removed, want, "{out}");
    let gained = |p: &str| (out.matches(p).count() - input.matches(p).count()) as u64;
    assert_eq!(gained("<MYCALL>"), want.my_callsign);
    assert_eq!(gained("<CALL-"), want.other_callsigns);
    assert_eq!(gained("<position removed>"), want.coordinates);
    assert_eq!(gained("<redacted>"), want.credentials);
    assert_eq!(gained("<email>"), want.email_addresses);
    assert_eq!(gained("<address>"), want.network_addresses);
    assert_eq!(gained("<mac>"), want.hardware_addresses);
    assert_eq!(gained("<message>"), want.messages);
    assert_eq!(
        gained("~") + gained("<computer>") + gained("<user>"),
        want.user_paths
    );
}

// ── 12, 13. Nothing written early; the file is the preview ───────────────────────────────────

/// Every file under `dir` with its length and time written.
fn tree(dir: &Path) -> Vec<(PathBuf, u64, Option<SystemTime>)> {
    let mut out = Vec::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        for e in std::fs::read_dir(&d).unwrap().flatten() {
            let p = e.path();
            let m = e.metadata().unwrap();
            if m.is_dir() {
                stack.push(p);
            } else {
                out.push((p, m.len(), m.modified().ok()));
            }
        }
    }
    out.sort();
    out
}

/// Building and re-rendering with every tick-box writes no file, in the data folder
/// or Downloads; only the save does, and it writes one. And the module has no network code.
#[test]
fn nothing_is_written_until_save_and_nothing_is_sent() {
    let data = Folder::new("data");
    let downloads = Folder::new("downloads");
    let paths = paths_in(&data.0);
    std::fs::write(&paths.diag_log, format!("{SESSION_A}\n{SESSION_B}\n")).unwrap();
    std::fs::write(&paths.crash_files[0], "crash").unwrap();
    let before = (tree(&data.0), tree(&downloads.0));
    let snapshot = Snapshot {
        settings: Some(settings_with_radio()),
        transmitting: Some(false),
    };
    let mut g = gather(&Disk, &paths, facts(), snapshot, UiContext::default());
    for o in [ReportOptions::default(), all_on()] {
        if o.log_full {
            g.load_full_log(&Disk);
        }
        let _ = render(&g, &o);
    }
    assert_eq!(
        (tree(&data.0), tree(&downloads.0)),
        before,
        "a file was written before Save"
    );
    let saved = save_into(&downloads.0, &g, &all_on()).unwrap();
    let after = tree(&downloads.0);
    assert_eq!(after.len(), 1, "the save writes one file");
    assert_eq!(after[0].0, PathBuf::from(&saved.path));
    assert_eq!(
        tree(&data.0),
        before.0,
        "the save writes nothing in the data folder"
    );

    // No network: none of these appear in the module's own code (its tests aside).
    let src = include_str!("../problem_report.rs");
    let code = &src[..src.find("#[cfg(test)]").expect("the tests are at the end")];
    for word in [
        "reqwest",
        "ureq",
        "TcpStream",
        "UdpSocket",
        "tempo_net::http",
        "open_external_url",
        "hyper::",
    ] {
        assert!(
            !code.contains(word),
            "network code in the report module: {word}"
        );
    }
}

/// The saved bytes equal the previewed text for the same tick-boxes, for each
/// combination of them.
#[test]
fn the_saved_file_is_the_preview_byte_for_byte() {
    let data = Folder::new("same-data");
    let downloads = Folder::new("same-dl");
    let paths = paths_in(&data.0);
    std::fs::write(
        &paths.diag_log,
        format!("{SESSION_A}\n{SESSION_B}\nrx: CQ W1AW FN31pr\n"),
    )
    .unwrap();
    let snapshot = Snapshot {
        settings: Some(settings_with_radio()),
        transmitting: Some(true),
    };
    let mut g = gather(&Disk, &paths, facts(), snapshot, UiContext::default());
    g.load_full_log(&Disk);
    for bits in 0u8..128 {
        let o = ReportOptions {
            summary: bits & 1 != 0,
            crash: bits & 2 != 0,
            log_recent: bits & 4 != 0,
            log_full: bits & 8 != 0,
            settings: bits & 16 != 0,
            audio_devices: bits & 32 != 0,
            include_my_callsign: bits & 64 != 0,
        };
        let preview = render(&g, &o);
        let saved = save_into(&downloads.0, &g, &o).unwrap();
        assert_eq!(saved.file_name, preview.file_name);
        assert_eq!(
            std::fs::read(&saved.path).unwrap(),
            preview.text.as_bytes(),
            "{o:?}"
        );
        // Each section's own text is exactly its bytes in the file.
        for v in &preview.sections {
            if let Some(t) = &v.text {
                assert!(preview.text.contains(t.as_str()), "{:?}", v.id);
            }
            assert_eq!(v.text.is_some(), v.included, "{:?}", v.id);
        }
    }
}

// ── 16. No Engine lock across a file read ────────────────────────────────────────────────────

/// Building a whole-log report never holds the Engine lock during a file read: at
/// every open no thread but the one that takes it every 20 ms throughout has it, and that thread
/// never waits long.
#[test]
fn building_a_report_never_holds_the_engine_lock_across_a_read() {
    let data = Folder::new("lock");
    let paths = paths_in(&data.0);
    // A big log, so the reads take real time.
    let mut big = String::from(SESSION_A);
    big.push('\n');
    for i in 0..30_000 {
        big.push_str(&format!(
            "2026-12-02 21:12:05Z  INFO   cat: poll {i} from 203.0.113.7 W1AW\n"
        ));
    }
    big.push_str(SESSION_B);
    std::fs::write(&paths.diag_log, &big).unwrap();
    std::fs::write(&paths.diag_log_prev, &big).unwrap();

    let engine: crate::SharedEngine = Arc::new(Mutex::new(tempo_app::engine::Engine::new(
        "K1ABC", "FN31", 0,
    )));
    let held = Arc::new(AtomicBool::new(false));
    let opens = Arc::new(AtomicU64::new(0));
    // Held by the prober below for as long as it asks for the engine's lock or has it: whoever has
    // this one knows that the prober has not got the other.
    let prober_out = Arc::new(Mutex::new(()));
    let files = Recording {
        opened: Mutex::new(Vec::new()),
        at_each_open: Some({
            let engine = Arc::clone(&engine);
            let held = Arc::clone(&held);
            let opens = Arc::clone(&opens);
            let prober_out = Arc::clone(&prober_out);
            Box::new(move || {
                opens.fetch_add(1, Ordering::Relaxed);
                // A builder that holds the engine here holds up the prober too, which then never
                // lets go of its own: that wait ends.
                let until = std::time::Instant::now() + std::time::Duration::from_secs(10);
                let mut out = prober_out.try_lock();
                while out.is_err() && std::time::Instant::now() < until {
                    std::thread::sleep(std::time::Duration::from_millis(1));
                    out = prober_out.try_lock();
                }
                if out.is_err() || engine.try_lock().is_err() {
                    held.store(true, Ordering::Relaxed);
                }
            })
        }),
    };
    // The radio loop's stand-in: takes the lock every 20 ms and notes the longest wait.
    let done = Arc::new(AtomicBool::new(false));
    let prober = {
        let engine = Arc::clone(&engine);
        let done = Arc::clone(&done);
        std::thread::spawn(move || {
            let mut longest = std::time::Duration::ZERO;
            while !done.load(Ordering::Relaxed) {
                let out = prober_out.lock().unwrap_or_else(|p| p.into_inner());
                let t = std::time::Instant::now();
                drop(engine.lock().unwrap_or_else(|p| p.into_inner()));
                longest = longest.max(t.elapsed());
                drop(out);
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
            longest
        })
    };
    let result = tauri::async_runtime::block_on(build(
        Some(Arc::clone(&engine)),
        Arc::new(files),
        paths,
        facts(),
        UiContext::default(),
        all_on(),
    ));
    done.store(true, Ordering::Relaxed);
    let longest = prober.join().unwrap();
    let (_, report) = result.expect("built");
    assert!(
        opens.load(Ordering::Relaxed) >= 3,
        "premise: files were read"
    );
    assert!(
        report
            .sections
            .iter()
            .any(|v| v.id == SectionId::LogFull && v.text.is_some()),
        "premise: the whole log was read"
    );
    assert!(
        report.text.contains("radios-configured"),
        "premise: the snapshot was taken"
    );
    assert!(
        !held.load(Ordering::Relaxed),
        "the Engine lock was held during a file read"
    );
    assert!(
        longest < std::time::Duration::from_millis(500),
        "the lock was waited on for {longest:?}"
    );
}

// ── 25. What "the last run crashed" means ────────────────────────────────────────────────────

/// A panic line in the previous session, or a crash file written
/// during it, is a crash; a session that merely lacks `clean shutdown` is not.
#[test]
fn the_last_run_crashed_only_on_a_panic_line_or_a_newer_crash_file() {
    let a_start = line_unix("2026-12-01 18:00:00Z").unwrap();
    let b_start = line_unix("2026-12-02 21:12:03Z").unwrap();
    assert_eq!(
        b_start - a_start,
        86_400 + 3 * 3_600 + 12 * 60 + 3,
        "the timestamp reader"
    );

    let panicked = format!(
        "{}\n2026-12-01 18:30:00Z  ERROR  panic: at crates/x.rs:1: boom\n{SESSION_B}",
        SESSION_A.lines().take(2).collect::<Vec<_>>().join("\n")
    );
    let r = last_run(&panicked, None);
    assert_eq!((r.kind, r.crashed), ("panic", true));
    assert_eq!(r.marker.as_deref(), Some("2026-12-01 18:30:00Z"));

    let no_clean = format!(
        "{}\n{SESSION_B}",
        SESSION_A.lines().take(2).collect::<Vec<_>>().join("\n")
    );
    let r = last_run(&no_clean, None);
    assert_eq!(
        (r.kind, r.crashed, r.marker),
        ("no-clean-shutdown", false, None)
    );

    let r = last_run(&no_clean, Some(a_start + 600));
    assert_eq!((r.kind, r.crashed), ("crash", true));
    assert_eq!(r.marker, Some(format!("crash-file:{}", a_start + 600)));

    // A crash file older than the previous session is not about it.
    let r = last_run(&no_clean, Some(a_start - 86_400));
    assert!(!r.crashed);
    // A clean run.
    let r = last_run(&format!("{SESSION_A}\n{SESSION_B}"), None);
    assert_eq!((r.kind, r.crashed), ("clean", false));
    // A panic in THIS session is not the last run's.
    let r = last_run(
        &format!("{SESSION_A}\n{SESSION_B}\n2026-12-02 21:20:00Z  ERROR  panic: at x.rs:1: now"),
        None,
    );
    assert!(!r.crashed);
    // No earlier session: unknown, not a crash.
    let r = last_run(SESSION_B, Some(b_start));
    assert_eq!((r.kind, r.crashed), ("unknown", false));

    // The same through the files.
    let dir = Folder::new("lastrun");
    let paths = paths_in(&dir.0);
    std::fs::write(&paths.diag_log, &panicked).unwrap();
    assert!(last_run_from(&Disk, &paths).crashed);
    std::fs::write(&paths.diag_log, format!("{SESSION_A}\n{SESSION_B}")).unwrap();
    assert!(!last_run_from(&Disk, &paths).crashed);
}

// ── The rest of the contract ─────────────────────────────────────────────────────────────────

/// The file's layout as report format 1 defines it, the recent log bounded with a line saying so, and
/// the bug form's fields as separate values.
#[test]
fn the_file_has_the_designed_layout_and_the_form_fields_stand_alone() {
    let dir = Folder::new("layout");
    let paths = paths_in(&dir.0);
    let mut log = String::new();
    for _ in 0..3 {
        log.push_str(SESSION_A);
        log.push('\n');
    }
    for i in 0..2_000 {
        log.push_str(&format!("2026-12-01 18:10:00Z  INFO   cat: line {i}\n"));
    }
    log.push_str(SESSION_B);
    std::fs::write(&paths.diag_log, &log).unwrap();
    std::fs::write(
        paths.os_files[0].clone(),
        "NAME=\"Example\"\nPRETTY_NAME=\"Example Linux 12\"\n",
    )
    .unwrap();
    let snapshot = Snapshot {
        settings: Some(settings_with_radio()),
        transmitting: Some(false),
    };
    let g = gather(&Disk, &paths, facts(), snapshot, UiContext::default());
    let r = render(&g, &ReportOptions::default());
    assert!(r
        .text
        .starts_with("==== NEXUS PROBLEM REPORT ====\nreport-format: 1\n"));
    assert!(r.text.ends_with("\n==== END ====\n"));
    let order: Vec<usize> = [
        "==== SUMMARY ====",
        "==== REMOVED ====",
        "==== CRASH ====",
        "==== LOG (recent",
    ]
    .iter()
    .map(|h| r.text.find(h).unwrap_or_else(|| panic!("{h}")))
    .collect();
    assert!(order.windows(2).all(|w| w[0] < w[1]), "{order:?}");
    assert!(
        !r.text.contains("==== SETTINGS"),
        "a section left out is absent, not empty"
    );
    assert!(r.text.contains("made-utc: 2026-12-02 21:40Z"));
    assert!(r.text.contains("os: Example Linux 12"));
    assert!(
        r.text
            .contains("radio-1: Icom IC-7300 (hamlib 3073) (in use)"),
        "{}",
        r.text
    );
    assert!(
        r.text
            .contains("radio-1-cat: serial, 38400\nradio-1-ptt: vox\n"),
        "{}",
        r.text
    );
    assert!(r.text.contains("included: summary crash log-recent"));
    assert!(r
        .text
        .contains("left-out-by-user: log-full settings audio-devices callsign"));
    assert!(r.text.contains("Crash".to_uppercase().as_str()));
    assert!(
        r.text.contains("earlier lines left out"),
        "the recent log is bounded"
    );
    let recent = r
        .sections
        .iter()
        .find(|v| v.id == SectionId::LogRecent)
        .unwrap();
    assert!(recent.text.as_ref().unwrap().lines().count() <= RECENT_MAX_LINES + 3);
    assert_eq!(r.file_name, "nexus-report-2026-12-02-2140Z.txt");
    assert_eq!(
        r.form,
        FormFields {
            version: "1.26.0-beta.3".into(),
            platform: "linux x86_64".into(),
            os_version: "Example Linux 12".into(),
            package: "other".into(),
            radio: "Icom IC-7300".into(),
        }
    );
    // A section that cannot be read says why and the rest still renders.
    let mut broken = g.clone();
    broken.log_recent = Err(format!("could not read {HOME}/x: denied"));
    let r = render(&broken, &ReportOptions::default());
    let v = r
        .sections
        .iter()
        .find(|v| v.id == SectionId::LogRecent)
        .unwrap();
    assert_eq!(v.error.as_deref(), Some("could not read ~/x: denied"));
    assert!(r
        .text
        .contains("Could not read this: could not read ~/x: denied"));
    assert!(r.text.contains("==== SUMMARY ===="));
}

/// The OS version, read without a new dependency.
#[test]
fn os_version_from_each_systems_own_source() {
    assert_eq!(
        os_from_os_release("NAME=Debian\nPRETTY_NAME=\"Debian GNU/Linux 12 (bookworm)\"\n")
            .as_deref(),
        Some("Debian GNU/Linux 12 (bookworm)")
    );
    assert_eq!(os_from_os_release("NAME='Arch'\n").as_deref(), Some("Arch"));
    assert_eq!(os_from_os_release("").as_deref(), None);
    let plist = "<dict><key>ProductName</key><string>macOS</string><key>ProductVersion</key>\n<string>14.5</string></dict>";
    assert_eq!(os_from_plist(plist).as_deref(), Some("macOS 14.5"));
    assert_eq!(
        windows_label("Windows 10 Pro", "24H2", "26100"),
        "Windows 11 Pro 24H2 (build 26100)"
    );
    assert_eq!(
        windows_label("Windows 10 Home", "22H2", "19045"),
        "Windows 10 Home 22H2 (build 19045)"
    );
    assert_eq!(
        package_kind(
            "linux",
            Some(Path::new("/tmp/.mount_x/usr/bin/nexus")),
            true,
            false,
            None
        ),
        "appimage"
    );
    assert_eq!(
        package_kind(
            "linux",
            Some(Path::new("/usr/bin/nexus")),
            false,
            false,
            None
        ),
        "system-package"
    );
    assert_eq!(
        package_kind(
            "macos",
            Some(Path::new("/Applications/Nexus.app/Contents/MacOS/nexus")),
            false,
            false,
            None
        ),
        "app"
    );
    let lad = Path::new("/lad");
    assert_eq!(
        package_kind(
            "windows",
            Some(&lad.join("Nexus").join("nexus.exe")),
            false,
            false,
            Some(lad)
        ),
        "installer"
    );
    assert_eq!(
        package_kind(
            "windows",
            Some(Path::new("/e/nexus.exe")),
            false,
            false,
            Some(lad)
        ),
        "portable"
    );
    assert_eq!(package_kind("linux", None, false, true, None), "source");
}

/// What the window sends is checked: a language, viewport and theme of the wrong shape become
/// `other`, the screen is one bounded line.
#[test]
fn the_windows_context_is_checked_before_use() {
    let u = sanitized(UiContext {
        language: "de".into(),
        viewport: "md".into(),
        theme: "dark".into(),
        screen: "Operate\n/ FT8".into(),
        ..UiContext::default()
    });
    assert_eq!(
        (u.language.as_str(), u.viewport.as_str(), u.theme.as_str()),
        ("de", "md", "dark")
    );
    assert_eq!(u.screen, "Operate / FT8");
    let u = sanitized(UiContext {
        language: "<script>".into(),
        viewport: "huge".into(),
        theme: "Dark Theme!".into(),
        screen: "x".repeat(500),
        ..UiContext::default()
    });
    assert_eq!(
        (u.language.as_str(), u.viewport.as_str(), u.theme.as_str()),
        ("other", "other", "other")
    );
    assert_eq!(u.screen.len(), 80);
}

// ── 17. Other people's messages are not in the report ───────────────────────────────────────

/// One line of each shape the diagnostic log writes a JS8 message or an APRS-IS relay in, read
/// off the code that writes them (`js8.rs`, `js8_links.rs`, the station's toasts). The words
/// marked `QZX` are the message text; nothing else on a line is.
const MESSAGE_LINES: &[&str] = &[
    "2026-12-02 21:20:00Z  INFO   js8: to me: W1AW: K1ABC QZXALPHA HELLO",
    "2026-12-02 21:20:01Z  INFO   js8: relayed via W1AW>VK2ABC: QZXBRAVO MEET AT NINE",
    "2026-12-02 21:20:02Z  INFO   js8: APRS-IS relay: W1AW-9 -> VK2ABC: QZXCHARLIE ON MY WAY",
    "2026-12-02 21:20:03Z  INFO   js8: APRS-IS relay not queued, the queue is full: @APRSIS MSG TO:VK2ABC QZXDELTA DE W1AW-9",
    "2026-12-02 21:20:04Z  INFO   js8: Auto-reply not made, the message box holds text: W1AW SNR -12 QZXECHO",
    "2026-12-02 21:20:05Z  INFO   js8: Auto-reply not sent, it needs 9 frames and one transmission at this speed holds 4: QZXFOXTROT",
    "2026-12-02 21:20:06Z  INFO   js8: APRS-IS relay not sent, no callsign is set: QZXGOLF",
    "2026-12-02 21:20:07Z  INFO   js8: Auto-reply not sent, no answer: W1AW: QZXHOTEL",
    "2026-12-02 21:20:08Z  INFO   tx: JS8 Relay frame withheld (not armed): K1ABC: W1AW QZXINDIA",
    "2026-12-02 21:20:09Z  INFO   tx: JS8 AprsRelay frame not keyed: 1500 Hz is outside the license's privileges: W1AW: QZXJULIET",
    // The same record as Nexus 1.26 and older spell it: a log on disk can still hold it.
    "2026-12-02 21:20:09Z  INFO   tx: JS8 AprsRelay frame not keyed: 1500 Hz is outside the licence's privileges: W1AW: QZXJULIET AGAIN",
    "2026-12-02 21:20:10Z  INFO   js8: to me: W1AW: K1ABC QZXKILO\n    QZXLIMA ON A SECOND LINE",
    // A `js8` record of a shape not listed (an older build's, or a new one): all of it is cut.
    "2026-12-02 21:20:11Z  INFO   js8: W1AW: QZXMIKE A SHAPE NOT LISTED",
];

/// Lines about JS8 and APRS that hold no message: they keep every word but the callsigns.
const NOT_MESSAGE_LINES: &[&str] = &[
    "2026-12-02 21:21:00Z  INFO   js8: band schedule: changed to 7.078000 MHz",
    "2026-12-02 21:21:01Z  INFO   js8: band schedule: frequency change held until the transmission ends",
    "2026-12-02 21:21:02Z  INFO   js8: QSY to center: dial 7.078000 → 7.079000 MHz, TX offset 1500 Hz",
    // The same record as Nexus 1.26 and older spell it: a log on disk can still hold it.
    "2026-12-02 21:21:02Z  INFO   js8: QSY to centre: dial 7.078000 → 7.079000 MHz, TX offset 1500 Hz",
    "2026-12-02 21:21:03Z  INFO   js8: Inbox full: oldest stored messages evicted",
    "2026-12-02 21:21:04Z  INFO   js8: Group message held 48 hours removed",
    "2026-12-02 21:21:05Z  INFO   js8: Relay chain over 8 hops refused",
    "2026-12-02 21:21:06Z  INFO   js8: Reply queue full: auto-reply dropped",
    "2026-12-02 21:21:07Z  INFO   js8: Idle watchdog: TX stopped, autoreply/relay/HB off",
    "2026-12-02 21:21:08Z  ERROR  js8: JS8Call's API UDP socket: address in use",
    "2026-12-02 21:21:09Z  INFO   tx: JS8 not keyed: transmit is off (queue dropped)",
    "2026-12-02 21:21:10Z  INFO   aprs: armed: peak 0.1234, 5 frames seen, 2 decoded in the last 60 s",
    "2026-12-02 21:21:11Z  INFO   tx: APRS not keyed: transmit is off (dropped)",
    "2026-12-02 21:21:12Z  WARN   aprs: the APRS ISS Doppler correction stopped: its tick panicked",
];

/// The same, with a callsign in them: the callsign goes, the rest of the line stays.
const NOT_MESSAGE_LINES_WITH_CALLS: &[(&str, &[&str])] = &[
    (
        "2026-12-02 21:22:00Z  INFO   js8: checksum failed from W1AW at 1500 Hz — message dropped",
        &["js8: checksum failed from <CALL-", "> at 1500 Hz — message dropped"],
    ),
    (
        "2026-12-02 21:22:01Z  INFO   js8: @ALLCALL from W1AW not answered (15-minute cap)",
        &["js8: @ALLCALL from <CALL-", "> not answered (15-minute cap)"],
    ),
    (
        "2026-12-02 21:22:02Z  INFO   js8: heartbeat from W1AW not acknowledged: acknowledged or answered on @ALLCALL in the last 15 minutes",
        &["js8: heartbeat from <CALL-", "> not acknowledged: acknowledged or answered"],
    ),
    (
        "2026-12-02 21:22:03Z  INFO   js8: W1AW heartbeats more often than every 55 minutes: added to \"Never acknowledge heartbeats from these callsigns\" (Settings ▸ JS8)",
        &["js8: <CALL-", "> heartbeats more often than every 55 minutes: added to"],
    ),
    (
        "2026-12-02 21:22:04Z  INFO   tx: APRS auto-ack to W1AW-9 skipped: the radio has the mic (Flex native audio)",
        &["tx: APRS auto-ack to <CALL-", "> skipped: the radio has the mic"],
    ),
];

/// Every word of every message line's text is gone from the report, and the line keeps its time,
/// level, event and what it says happened.
#[test]
fn js8_and_aprs_message_text_is_masked_and_the_line_keeps_its_shape() {
    let input = MESSAGE_LINES.join("\n");
    let (out, removed) = scrub(&input);
    // One for each line a message was cut from, the continuation line included.
    assert_eq!(removed.messages, 14, "{out}");
    for word in [
        "QZX",
        "HELLO",
        "MEET",
        "NINE",
        "ON MY WAY",
        "SNR -12",
        "SECOND LINE",
        "NOT LISTED",
    ] {
        assert!(!out.contains(word), "{word} reached the report:\n{out}");
    }
    let out_lines: Vec<&str> = out.split('\n').collect();
    let in_lines: Vec<&str> = input.split('\n').collect();
    assert_eq!(out_lines.len(), in_lines.len(), "{out}");
    for (i, o) in in_lines.iter().zip(&out_lines) {
        assert!(o.ends_with("<message>"), "{o}");
        if i.starts_with("    ") {
            assert_eq!(*o, "    <message>");
        } else {
            // Time, level and event as written.
            assert_eq!(&o[..33], &i[..33], "{o}");
        }
    }
    // The part of each line that says what happened is still there.
    for (k, head) in [
        "js8: to me: <message>",
        "js8: relayed via <CALL-1>><CALL-2>: <message>",
        "js8: APRS-IS relay: <CALL-1> -> <CALL-2>: <message>",
        "js8: APRS-IS relay not queued, the queue is full: <message>",
        "js8: Auto-reply not made, the message box holds text: <message>",
        "js8: Auto-reply not sent, it needs 9 frames and one transmission at this speed holds 4: <message>",
        "js8: APRS-IS relay not sent, no callsign is set: <message>",
        "js8: Auto-reply not sent, no answer: <message>",
        "tx: JS8 Relay frame withheld (not armed): <message>",
        "tx: JS8 AprsRelay frame not keyed: 1500 Hz is outside the license's privileges: <message>",
        "tx: JS8 AprsRelay frame not keyed: 1500 Hz is outside the licence's privileges: <message>",
        "js8: to me: <message>",
        "js8: <message>",
    ]
    .iter()
    .enumerate()
    {
        let line = out_lines.iter().filter(|l| !l.starts_with("    ")).nth(k).unwrap();
        assert!(line.ends_with(head), "{line}\n  wanted it to end: {head}");
    }
}

/// A log excerpt can begin part-way through a record, so its first lines can be a cut message's
/// continuation, alone or under the line that says what was left out. They are cut and counted
/// like any other; an indented line under a line of its own (a component stack) keeps its text.
#[test]
fn a_continuation_line_at_the_front_of_an_excerpt_is_cut() {
    for input in [
        "    QZX MEET AT NINE\n    QZX SECOND LINE\n2026-12-02 21:20:00Z  INFO   startup: ready",
        "... 3 earlier lines left out ...\n    QZX MEET AT NINE\n2026-12-02 21:20:00Z  INFO   startup: ready",
    ] {
        let (out, removed) = scrub(input);
        assert!(!out.contains("QZX"), "the message reached the report:\n{out}");
        let cut = input.matches("\n    ").count() + usize::from(input.starts_with("    "));
        assert_eq!(removed.messages, cut as u64, "{out}");
        assert_eq!(out.matches("    <message>").count(), cut, "{out}");
        assert!(out.ends_with("startup: ready"), "{out}");
    }
    let (out, removed) = scrub("component-stack:\n    at LogPane (pane.tsx:12)");
    assert_eq!(out, "component-stack:\n    at LogPane (pane.tsx:12)");
    assert_eq!(removed.messages, 0);
}

/// Lines about JS8 and APRS that carry no message keep their words.
#[test]
fn js8_and_aprs_lines_without_a_message_keep_their_text() {
    for line in NOT_MESSAGE_LINES {
        let (out, removed) = scrub(line);
        assert_eq!(out, *line);
        assert_eq!(removed.messages, 0);
    }
    for (line, kept) in NOT_MESSAGE_LINES_WITH_CALLS {
        let (out, _) = scrub(line);
        assert!(!out.contains("<message>"), "{out}");
        for k in *kept {
            assert!(out.contains(k), "{out}\n  lost: {k}");
        }
    }
    // A line that is not a log record is not judged as one.
    let (out, _) = scrub("relayed via W1AW: these are not log words");
    assert!(out.contains("these are not log words"), "{out}");
}

/// The masking is the report's alone: building a report from a log holding every message shape
/// leaves the log on disk byte for byte as it was, and the report holds none of the words.
#[test]
fn message_text_stays_in_the_log_on_disk_and_out_of_the_report() {
    let data = Folder::new("messages");
    let paths = paths_in(&data.0);
    let log = format!("{SESSION_A}\n{SESSION_B}\n{}\n", MESSAGE_LINES.join("\n"));
    std::fs::write(&paths.diag_log, &log).unwrap();
    let snapshot = Snapshot {
        settings: Some(settings_with_radio()),
        transmitting: Some(false),
    };
    let mut g = gather(&Disk, &paths, facts(), snapshot, UiContext::default());
    g.load_full_log(&Disk);
    for o in [ReportOptions::default(), all_on()] {
        let r = render(&g, &o);
        assert!(!r.text.contains("QZX"), "{}", r.text);
        assert!(r.text.contains("<message>"), "{}", r.text);
    }
    assert_eq!(std::fs::read_to_string(&paths.diag_log).unwrap(), log);
}

/// A non-ASCII character just before `/CALL` (a folder named in French, Russian or Japanese) is
/// scrubbed like an ASCII folder: the call masked, the folder kept, and no panic on the way.
#[test]
fn a_non_ascii_folder_before_a_call_is_scrubbed_like_an_ascii_one() {
    let (ascii, _) = scrub("adif: wrote /home/qzxacct/Downloads/W1AW.adi");
    assert_eq!(ascii, "adif: wrote ~/Downloads/<CALL-1>.adi");
    for folder in ["Téléchargements", "Загрузки", "ダウンロード"] {
        let (out, removed) = scrub(&format!("adif: wrote /home/qzxacct/{folder}/W1AW.adi"));
        assert_eq!(out, format!("adif: wrote ~/{folder}/<CALL-1>.adi"));
        assert_eq!(removed.other_callsigns, 1, "{out}");
    }
    // A prefix right after a multi-byte character still goes with the masked call.
    for lead in ["é", "Ж", "ダ"] {
        let (out, _) = scrub(&format!("qso: {lead}PJ4/W1AW"));
        assert_eq!(out, format!("qso: {lead}<CALL-1>"));
    }
    let (ascii, _) = scrub("qso: -PJ4/W1AW");
    assert_eq!(ascii, "qso: -<CALL-1>");
}

/// A Windows or WSL home head (`C:`, `/mnt/c`) whose letters an earlier `/home/<name>` already
/// turned into `~` is not cut a second time: no panic, with or without multi-byte text before it.
#[test]
fn a_home_head_already_replaced_is_not_cut_again() {
    for lead in ["", "éé", "Жж", "ダ"] {
        let (out, removed) = scrub(&format!("x {lead}/home/mnt/c/Users/bob/y"));
        assert_eq!(out, format!("x {lead}~/c~/y"));
        assert_eq!(removed.user_paths, 2, "{out}");
    }
    // A head copied as written is still dropped with the account.
    let (out, _) = scrub("x éé/mnt/c/Users/bob/y");
    assert_eq!(out, "x éé~/y");
}

/// The scrubber never panics, whatever the text: a few hundred lines built from ASCII,
/// multi-byte characters, separators, calls and the shapes each rule looks for.
#[test]
fn the_scrubber_never_panics_on_mixed_text() {
    const PIECES: &[&str] = &[
        "a",
        "Z",
        "9",
        " ",
        "/",
        "-",
        ".",
        ":",
        "\\",
        "@",
        "=",
        "\n",
        "    ",
        "é",
        "Ж",
        "ダ",
        "😀",
        "W1AW",
        "PJ4",
        "K1ABC",
        "KD9XYZ",
        "/P",
        "-9",
        "FN31pr",
        "/home/",
        "/Users/",
        "/mnt/c",
        "mnt",
        "C:",
        "\\Users\\",
        "qzxacct",
        "QZXHOST-PC",
        "example.org",
        "203.0.113.7",
        "2001:db8::1",
        "aa:bb:cc:dd:ee:ff",
        "lat=",
        "41.712",
        ", -72.727",
        "N",
        "E",
        "2026-12-02 21:20:00Z  INFO   js8: ",
        "to me: ",
        "clubKEYqzx1234",
        "/dev/",
        "/dev/cu.",
        "by-id/usb-",
        "FTDIBUS#VID_",
        "\\\\?\\",
        "\"",
        "capture on ",
        ", out ",
        "device(s) when opening: ",
        "OneDrive - ",
        "Bluetooth ",
        "&001A7DDA7113",
        "-MacBook.local",
    ];
    let id = identity();
    let mut seed: u64 = 0x2545_F491_4F6C_DD1D;
    let mut next = move || {
        seed = seed
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (seed >> 33) as usize
    };
    for _ in 0..600 {
        let n = 1 + next() % 14;
        let text: String = (0..n).map(|_| PIECES[next() % PIECES.len()]).collect();
        for include_mycall in [false, true] {
            let t = text.clone();
            let id = &id;
            let r = std::panic::catch_unwind(move || Scrubber::new(id, include_mycall).scrub(&t));
            assert!(r.is_ok(), "the scrubber panicked on {text:?}");
        }
    }
}

// ── Serial device names ──────────────────────────────────────────────────────────────────────

/// Log lines that name a serial port as it was configured, in the shapes their writers use: the
/// CAT fallback, the virtual-port note, a port not found at launch and a followed one, a rotctld
/// spawn, the PTT method and a failed manual key (which names the port by its last segment), and
/// the RTTY FSK keyline's three. Every serial number in them is invented (`FAKESN…`).
const PORT_LINES: &str = "\
2026-12-02 21:12:05Z  WARN   cat: IC-7300: native CI-V on /dev/serial/by-id/usb-Silicon_Labs_CP2102_USB_to_UART_Bridge_Controller_FAKESN01-if00-port0 @ 115200 baud failed (No such file or directory (os error 2)); falling back to rigctld
2026-12-02 21:12:06Z  INFO   cat: /dev/tty.usbserial-FAKESN02 is a virtual port (a pseudo-terminal: no RTS/DTR lines, no baud): opening it without holding the lines or setting a rate
2026-12-02 21:12:07Z  WARN   ports: /dev/serial/by-id/usb-FTDI_FT232R_USB_UART_FAKESN03-if00-port0 isn't on this computer now. Ports here: /dev/ttyUSB0, /dev/serial/by-id/usb-1a86_USB_Serial_FAKESN04-if00-port0.
2026-12-02 21:12:08Z  INFO   ports: The CAT port moved from COM5 to FTDIBUS\\VID_0403+PID_6001+FAKESN05A\\0000; Nexus followed it.
2026-12-02 21:12:09Z  INFO   proc: rotctld for model 603 on /dev/cu.usbserial-FAKESN06 @ 9600 baud (tcp 4533) — /usr/bin/rotctld
2026-12-02 21:12:10Z  INFO   ptt: PTT method: RTS on \\\\?\\USB#VID_0403&PID_6015#FAKESN07#{86e0d1e0-8089-11d0-9ce4-08003e301f73}; CAT through rigctld; CAT share off
2026-12-02 21:12:11Z  INFO   ptt: manual PTT key refused, nothing keyed: Input/output error; PTT method RTS on usb-FTDI_FT232R_USB_UART_FAKESN08-if00-port0, CAT through rigctld
2026-12-02 21:12:12Z  INFO   ptt: manual PTT key refused, nothing keyed: Input/output error; PTT method DTR on cu.usbserial-FAKESN09, CAT through rigctld
2026-12-02 21:12:13Z  WARN   tx: RTTY FSK on /dev/serial/by-id/usb-FTDI_FT232R_USB_UART_FAKESN10-if00-port0 (DTR): 3 of 120 line changes failed in the last over; the first error was: Input/output error (os error 5)
2026-12-02 21:12:14Z  WARN   tx: RTTY FSK on /dev/cu.usbserial-FAKESN11 (RTS): the port did not open: Device or resource busy
2026-12-02 21:12:15Z  WARN   tx: RTTY FSK on \\\\?\\FTDIBUS#VID_0403+PID_6001+FAKESN12A#0000 (DTR): the port did not open: Access is denied.";

/// Serial device names that carry the device's own serial number never reach a report made with
/// the default options; the plain names a reader needs (`COM5`, `/dev/ttyUSB0`) stay, and so does
/// the rest of each line. The log on disk keeps the full names.
#[test]
fn serial_numbers_in_port_names_never_reach_the_default_report() {
    let dir = Folder::new("ports");
    let log = format!("{SESSION_B}\n{PORT_LINES}\n");
    std::fs::write(dir.0.join("nexus-diag.log"), &log).unwrap();
    let snapshot = Snapshot {
        settings: Some(settings_with_radio()),
        transmitting: Some(false),
    };
    let g = gather(
        &Disk,
        &paths_in(&dir.0),
        facts(),
        snapshot,
        UiContext::default(),
    );
    let report = render(&g, &ReportOptions::default());
    let text = &report.text;
    let leaked: Vec<String> = (1..=12)
        .map(|n| format!("FAKESN{n:02}"))
        .filter(|sn| text.contains(sn.as_str()))
        .collect();
    assert!(
        leaked.is_empty(),
        "serial numbers in the report: {leaked:?}\n{text}"
    );
    for kept in [
        "IC-7300: native CI-V on <port> @ 115200 baud failed",
        "cat: <port> is a virtual port",
        "Ports here: /dev/ttyUSB0, <port>.",
        "moved from COM5 to <port>; Nexus followed it.",
        "rotctld for model 603 on <port> @ 9600 baud (tcp 4533)",
        "PTT method: RTS on <port>; CAT through rigctld",
        "PTT method RTS on <port>, CAT through rigctld",
        "PTT method DTR on <port>, CAT through rigctld",
        "RTTY FSK on <port> (DTR): 3 of 120 line changes failed",
        "RTTY FSK on <port> (RTS): the port did not open: Device or resource busy",
        "RTTY FSK on <port> (DTR): the port did not open: Access is denied.",
    ] {
        assert!(text.contains(kept), "missing {kept:?} in\n{text}");
    }
    assert_eq!(
        report.removed.hardware_addresses, 12,
        "{:?}",
        report.removed
    );
    let on_disk = std::fs::read_to_string(dir.0.join("nexus-diag.log")).unwrap();
    assert!(on_disk.contains("FAKESN01") && on_disk.contains("FAKESN12A"));
}

/// The rule's own boundary: a plain name and number is kept, and nothing that is not a serial
/// device name (a call, a frequency, a file path, a pipe, a host) is touched by it.
#[test]
fn the_port_rule_keeps_plain_names_and_everything_else() {
    for plain in [
        "COM3",
        "com12",
        "\\\\.\\COM7",
        "/dev/ttyUSB0",
        "/dev/ttyS0",
        "/dev/ttyACM1",
        "/dev/pts/3",
        "/dev/null",
        "K1ABC",
        "W1AW/P",
        "14074000",
        "14.074",
        "FN31",
        "/home/qzxacct/x.log",
        "C:\\Users\\x\\nexus.log",
        "\\\\?\\C:\\Program Files\\Nexus",
        "\\\\.\\pipe\\rig",
        "usb-audio",
        "cu",
        "dxc.example.org",
    ] {
        assert!(
            !names_a_serial_device(plain),
            "{plain:?} taken for a serial device"
        );
    }
    for device in [
        "/dev/serial/by-id/usb-FTDI_FT232R_USB_UART_FAKESN21-if00-port0",
        "/dev/serial/by-path/pci-0000:00:14.0-usb-0:2:1.0-port0",
        "/dev/cu.usbserial-FAKESN22",
        "/dev/tty.usbserial-FAKESN23",
        "/dev/cu.SLAB_USBtoUART",
        "cu.usbserial-FAKESN24",
        "tty.usbmodemFAKESN25",
        "usb-FTDI_FT232R_USB_UART_FAKESN26-if00-port0",
        "FTDIBUS\\VID_0403+PID_6001+FAKESN27A\\0000",
        "\\\\?\\FTDIBUS#VID_0403+PID_6001+FAKESN28A#0000",
        "USB\\VID_10C4&PID_EA60\\FAKESN29",
        "\\\\?\\usb#vid_10c4&pid_ea60#fakesn30#{a5dcbf10-6530-11d2-901f-00c04fb951ed}",
        "BTHENUM\\{00001101-0000-1000-8000-00805f9b34fb}_LOCALMFG&0002\\7&FAKESN31&0&C",
    ] {
        assert!(
            names_a_serial_device(device),
            "{device:?} not taken for one"
        );
    }
    let (line, removed) = scrub("K1ABC on 14074000 Hz via COM3 and /dev/ttyUSB0 at 19200 baud");
    assert_eq!(removed.hardware_addresses, 0, "{line}");
    assert!(
        line.ends_with("on 14074000 Hz via COM3 and /dev/ttyUSB0 at 19200 baud"),
        "{line}"
    );
}

/// A port name is found whatever stands in front of it, as long as that character cannot be part
/// of the name: a no-break space, curly or angle quotes, braces, an arrow, a bar, `@`, `*`, a tab,
/// square brackets, `=`, `:`, an option letter glued to it (`-r/dev/…`), a Rust Debug string
/// with escaped quotes, and JSON. Each line holds one name, so the count is one per line.
#[test]
fn a_port_name_is_found_after_any_neighbour() {
    for line in [
        "on\u{a0}/dev/cu.usbserial-FAKESN41 failed",
        "port \u{201c}/dev/cu.usbserial-FAKESN42\u{201d} failed",
        "port \u{2018}/dev/cu.usbserial-FAKESN43\u{2019} failed",
        "port \u{ab}/dev/cu.usbserial-FAKESN44\u{bb} failed",
        "{/dev/cu.usbserial-FAKESN45} failed",
        "COM5\u{2192}/dev/cu.usbserial-FAKESN46 moved",
        "a|/dev/cu.usbserial-FAKESN47|b",
        "x@/dev/cu.usbserial-FAKESN48 failed",
        "*/dev/cu.usbserial-FAKESN49 failed",
        "rotctld -r/dev/cu.usbserial-FAKESN50 -m 603",
        "on\t/dev/cu.usbserial-FAKESN51\tfailed",
        "ports [/dev/cu.usbserial-FAKESN52] here",
        "port=/dev/cu.usbserial-FAKESN53 failed",
        "port:/dev/cu.usbserial-FAKESN54 failed",
        "port:cu.usbserial-FAKESN55 failed",
        "Some(\"\\\"/dev/cu.usbserial-FAKESN56\\\"\")",
        "Some(\"\\\\\\\\?\\\\FTDIBUS#VID_0403+PID_6001+FAKESN57A#0000\")",
        "{\"port\":\"/dev/serial/by-id/usb-FTDI_X_FAKESN58-if00-port0\",\"baud\":9600}",
        "PTT on\u{a0}usb-FTDI_FT232R_USB_UART_FAKESN59-if00-port0, CAT",
    ] {
        let (out, removed) = scrub(line);
        assert!(!out.contains("FAKESN"), "leaked: {line:?} -> {out:?}");
        assert_eq!(removed.hardware_addresses, 1, "{line:?} -> {out:?}");
    }
    let (out, _) = scrub("port \u{201c}/dev/cu.usbserial-FAKESN42\u{201d} failed");
    assert!(out.ends_with("port \u{201c}<port>\u{201d} failed"), "{out}");
    let (out, _) = scrub("{/dev/cu.usbserial-FAKESN45} failed");
    assert!(out.ends_with("{<port>} failed"), "{out}");
    let (out, _) = scrub("Some(\"\\\"/dev/cu.usbserial-FAKESN56\\\"\")");
    assert!(out.ends_with("Some(\"\\\"<port>\\\"\")"), "{out}");
    let (out, _) =
        scrub("{\"port\":\"/dev/serial/by-id/usb-FTDI_X_FAKESN58-if00-port0\",\"baud\":9600}");
    assert!(
        out.ends_with("{\"port\":\"<port>\",\"baud\":9600}"),
        "{out}"
    );
}

/// What a report needs stays, and is not counted: a path on a drive whose folders happen to look
/// like a USB device name, ALSA, shared-memory and USB-bus nodes under `/dev/` (they say which card
/// or bus an error was about), a file path that only passes through a folder named `dev`, and a
/// host whose first label is `cu` or `tty` (the host rule's, not this one's).
#[test]
fn the_port_rule_keeps_what_a_report_needs() {
    for kept in [
        "D:\\USB\\Nexus\\log.adi",
        "E:\\usb-stick-if1\\x",
        "\\\\?\\C:\\USB\\Nexus",
        "/dev/snd/pcmC1D0p",
        "/dev/shm/x",
        "/dev/bus/usb/001/004",
        "/dev/pts/3",
        "~/dev/cu.txt",
        "/opt/dev/tty.cfg",
    ] {
        let (out, removed) = scrub(&format!("open {kept} failed"));
        assert!(
            out.ends_with(&format!("open {kept} failed")),
            "{kept:?} -> {out:?}"
        );
        assert_eq!(removed.hardware_addresses, 0, "{kept:?} -> {out:?}");
    }
    for host in ["cu.example.org", "tty.example.net"] {
        assert!(
            !names_a_serial_device(host),
            "{host:?} taken for a serial device"
        );
        let (out, removed) = scrub(&format!("node {host} answered"));
        assert!(
            out.contains("node <address> answered"),
            "{host:?} -> {out:?}"
        );
        assert_eq!(removed.hardware_addresses, 0, "{host:?} -> {out:?}");
        assert_eq!(removed.network_addresses, 1, "{host:?} -> {out:?}");
    }
}

/// Two device-name shapes no earlier case reaches on its own: a Windows instance from a vendor's
/// own bus enumerator, which only its `VID_` and `PID_` give away, and a `by-id` link cut to its
/// last segment for a device that has no interface number (no `-if…`).
#[test]
fn vendor_bus_instances_and_by_id_names_without_an_interface_are_ports() {
    for device in [
        "SILABSER\\VID_10C4&PID_EA60\\FAKESN61",
        "usb-FTDI_FT232R_USB_UART_FAKESN62",
        "/dev/serial/by-id/usb-FTDI_FT232R_USB_UART_FAKESN63",
        "/dev/snd/by-id/usb-Burr-Brown_USB_Audio_CODEC_FAKESN64-00",
    ] {
        assert!(
            names_a_serial_device(device),
            "{device:?} not taken for one"
        );
        let (out, removed) = scrub(&format!("PTT on {device}, CAT through rigctld"));
        assert!(
            out.ends_with("PTT on <port>, CAT through rigctld"),
            "{device:?} -> {out:?}"
        );
        assert_eq!(removed.hardware_addresses, 1, "{device:?} -> {out:?}");
    }
}

// ── Personal names the log carries: sound devices, a company, Bluetooth, a Mac's name ──────────

/// One line for each writer that puts a sound device's name in the log (the census is in
/// `Scrubber::devices`), every name invented. The first device is also in Settings, and the last
/// line is a writer nobody listed, which names it without quotes.
const DEVICE_LINES: &str = "\
2026-12-02 21:12:05Z  INFO   audio: radio loop starting (in \"Microphone (Testperson's Earbuds Hands-Free)\", out \"Speakers (USB Audio CODEC)\")
2026-12-02 21:12:06Z  INFO   audio: capture opened on \"Microphone (Testperson's Earbuds Hands-Free)\" (launch)
2026-12-02 21:12:07Z  INFO   audio: capture delivering on \"Qzxperson Line In (USB Audio CODEC)\" after 850 ms
2026-12-02 21:12:08Z  WARN   audio: capture on \"Qzxperson Line In (USB Audio CODEC)\" delivered nothing for 10 s — reopening (attempt 2)
2026-12-02 21:12:09Z  INFO   audio: capture on \"Qzxperson Line In (USB Audio CODEC)\" is delivering again
2026-12-02 21:12:10Z  INFO   audio: capture opened on \"hw:CARD=Device,DEV=0\" (radio 2)
2026-12-02 21:12:11Z  INFO   audio: capture FAILED to open on \"Testperson's Headphones\": audio input device \"Testperson's Headphones\" is not available. The audio backend offered 2 input device(s) when opening: Qzxperson Studio Mic, Line In (USB Audio CODEC). If it is on the menu but not in that list, the backend dropped it while probing — commonly because it is already open in another application. \"Testperson's Headphones 2\" looks like the same device under a new Windows number or different spacing: to use it instead, pick it in Settings ▸ Radio ▸ Audio. Nexus does not switch audio devices by itself.
2026-12-02 21:12:12Z  INFO   audio: capture still failing to open on \"Testperson's Headphones\" after 3 attempts, next try in 30 s: audio input device \"Testperson's Headphones\" is not available. The audio backend offered 0 input device(s) when opening. If it is on the menu but not in that list, the backend dropped it while probing — commonly because it is already open in another application.
2026-12-02 21:12:13Z  ERROR  audio: sound card failed to open: audio output device \"Speakers (Qzxperson Bluetooth)\" is not available. The audio backend offered 1 output device(s) when opening: Speakers (USB Audio CODEC). If it is on the menu but not in that list, the backend dropped it while probing — commonly because it is already open in another application.
2026-12-02 21:12:14Z  WARN   audio: computer microphone \"Testperson's Desk Microphone\" would not open: microphone \"Testperson's Desk Microphone\" not found
2026-12-02 21:12:15Z  INFO   tx: Computer microphone over armed: microphone \"Qzxperson Webcam Mic\", gain +0.0 dB, TX audio level 0.50
2026-12-02 21:12:16Z  INFO   tx: FT8 not keyed: the transmit audio output would not open (audio output device \"Speakers (Qzxperson Bluetooth)\" is not available. The audio backend offered 0 output device(s) when opening. If it is on the menu but not in that list, the backend dropped it while probing — commonly because it is already open in another application.); transmit halted
2026-12-02 21:12:17Z  WARN   tx: computer microphone over not keyed: the TX audio output would not open (audio output device \"Speakers (Qzxperson Bluetooth)\" is not available. The audio backend offered 0 output device(s) when opening.)
2026-12-02 21:12:18Z  INFO   audio: radio loop starting (in \"<system default>\", out \"<system default>\")
2026-12-02 21:12:19Z  WARN   audio: a later writer: Microphone (Testperson's Earbuds Hands-Free) went quiet";

fn device_report(o: &ReportOptions, dir: &Folder) -> (Gathered, ProblemReport) {
    std::fs::write(
        dir.0.join("nexus-diag.log"),
        format!("{SESSION_B}\n{DEVICE_LINES}\n"),
    )
    .unwrap();
    let mut s = settings_with_radio();
    s.audio_in = "Microphone (Testperson's Earbuds Hands-Free)".into();
    s.radios[0].audio_in = "Microphone (Testperson's Earbuds Hands-Free)".into();
    let snapshot = Snapshot {
        settings: Some(s),
        transmitting: Some(false),
    };
    let g = gather(
        &Disk,
        &paths_in(&dir.0),
        facts(),
        snapshot,
        UiContext::default(),
    );
    let report = render(&g, o);
    (g, report)
}

/// Sound device names never reach a report made with the default options: each becomes
/// `<device-N>`, numbered per distinct name, with a kind told by fixed words when the name has one, and the words around it
/// still say which device it was (capture, playback, microphone, the list offered). Ticking
/// "Audio device names" keeps them, the log on disk keeps them, and the saved file is the preview.
#[test]
fn sound_device_names_never_reach_the_default_report() {
    let dir = Folder::new("devices");
    let (g, report) = device_report(&ReportOptions::default(), &dir);
    let text = &report.text;
    for name in ["Testperson", "Qzxperson"] {
        assert!(!text.contains(name), "{name} in the report:\n{text}");
    }
    for kept in [
        "audio: radio loop starting (in \"<device-1: Bluetooth headset>\", out \"<device-2: USB audio codec>\")",
        "audio: capture opened on \"<device-1: Bluetooth headset>\" (launch)",
        "audio: capture delivering on \"<device-3: USB audio codec>\" after 850 ms",
        "audio: capture on \"<device-3: USB audio codec>\" delivered nothing for 10 s — reopening (attempt 2)",
        "audio: capture on \"<device-3: USB audio codec>\" is delivering again",
        "audio: capture opened on \"hw:CARD=Device,DEV=0\" (radio 2)",
        "audio: capture FAILED to open on \"<device-4: headphones>\": audio input device \"<device-4: headphones>\" is not available. The audio backend offered 2 input device(s) when opening: <device-6: microphone>, <device-7: USB audio codec>. If it is on the menu",
        "application. \"<device-5: headphones>\" looks like the same device under a new Windows number",
        "audio: capture still failing to open on \"<device-4: headphones>\" after 3 attempts, next try in 30 s: audio input device \"<device-4: headphones>\" is not available. The audio backend offered 0 input device(s) when opening. If it",
        "audio: sound card failed to open: audio output device \"<device-8: Bluetooth device>\" is not available. The audio backend offered 1 output device(s) when opening: <device-2: USB audio codec>. If it",
        "audio: computer microphone \"<device-9: microphone>\" would not open: microphone \"<device-9: microphone>\" not found",
        "tx: Computer microphone over armed: microphone \"<device-10: microphone>\", gain +0.0 dB, TX audio level 0.50",
        "tx: FT8 not keyed: the transmit audio output would not open (audio output device \"<device-8: Bluetooth device>\" is not available.",
        "tx: computer microphone over not keyed: the TX audio output would not open (audio output device \"<device-8: Bluetooth device>\" is not available. The audio backend offered 0 output device(s) when opening.)",
        "audio: radio loop starting (in \"<system default>\", out \"<system default>\")",
        "audio: a later writer: <device-1: Bluetooth headset> went quiet",
    ] {
        assert!(text.contains(kept), "missing {kept:?} in\n{text}");
    }
    assert_eq!(
        report.removed.hardware_addresses, 21,
        "{:?}",
        report.removed
    );
    // The saved file is the preview.
    let out = Folder::new("devices-saved");
    let saved = save_into(&out.0, &g, &ReportOptions::default()).unwrap();
    let on_file = std::fs::read_to_string(out.0.join(&saved.file_name)).unwrap();
    assert_eq!(&on_file, text);
    // The log on disk keeps every name.
    let on_disk = std::fs::read_to_string(dir.0.join("nexus-diag.log")).unwrap();
    assert!(on_disk.contains("Testperson's Earbuds") && on_disk.contains("Qzxperson Webcam Mic"));
    // Ticked, the names are the operator's to share, in the log as in their own section.
    let ticked = ReportOptions {
        audio_devices: true,
        ..ReportOptions::default()
    };
    let (_, report) = device_report(&ticked, &dir);
    assert!(
        report.text.contains(
            "capture opened on \"Microphone (Testperson's Earbuds Hands-Free)\" (launch)"
        ),
        "{}",
        report.text
    );
    assert!(report
        .text
        .contains("microphone \"Qzxperson Webcam Mic\", gain"));
    assert!(report
        .text
        .contains("audio-in: Microphone (Testperson's Earbuds Hands-Free)"));
}

/// The company in a work OneDrive folder (`OneDrive - <Company>`) becomes `<org>`, in every
/// shape a path is logged in; a personal OneDrive folder and the rest of the path stay.
#[test]
fn a_onedrive_company_name_becomes_org() {
    let cases = [
        (
            "logbook: imported C:\\Users\\qzxacct\\OneDrive - Qzxcorp Widgets Ltd\\Documents\\log.adi (3 contacts)",
            "logbook: imported ~\\OneDrive - <org>\\Documents\\log.adi (3 contacts)",
        ),
        (
            "logbook: path \"D:\\\\Sync\\\\OneDrive - Qzxcorp K1QZX Club\\\\log.adi\" kept",
            "logbook: path \"D:\\\\Sync\\\\OneDrive - <org>\\\\log.adi\" kept",
        ),
        (
            "logbook: /mnt/c/Users/qzxacct/OneDrive - Qzxcorp Widgets Ltd/Documents/log.adi",
            "logbook: ~/OneDrive - <org>/Documents/log.adi",
        ),
        (
            "logbook: the folder is E:\\onedrive - Qzxcorp Widgets Ltd",
            "logbook: the folder is E:\\onedrive - <org>",
        ),
        (
            "logbook: C:\\Users\\qzxacct\\OneDrive\\Documents\\log.adi",
            "logbook: ~\\OneDrive\\Documents\\log.adi",
        ),
    ];
    for (line, want) in cases {
        let (out, _) = scrub(line);
        assert_eq!(out, want, "{line:?}");
    }
    let (_, removed) = scrub("E:\\OneDrive - Qzxcorp Widgets Ltd\\a.adi");
    assert_eq!(removed.user_paths, 1, "{removed:?}");
}

/// A Bluetooth address written without separators becomes `<mac>` where the line is about
/// Bluetooth or the address sits in a Windows device instance; the hex a report needs stays:
/// frequencies, crash addresses, error codes, hashes, a GUID's last group, and 12 hex digits
/// in a line that is not about Bluetooth.
#[test]
fn a_bare_bluetooth_address_becomes_mac_and_other_hex_stays() {
    let cases = [
        (
            "ports: COM7 is a Bluetooth link to 001A7DDA7113",
            "ports: COM7 is a Bluetooth link to <mac>",
        ),
        (
            "ports: bluetooth device 001a7dda7113 paired",
            "ports: bluetooth device <mac> paired",
        ),
        (
            "ports: COM9 is {00001101-0000-1000-8000-00805F9B34FB}_LOCALMFG&0002\\7&1D2E3F40&0&001A7DDA7113_C00000000",
            "ports: COM9 is {00001101-0000-1000-8000-00805F9B34FB}_LOCALMFG&0002\\7&1D2E3F40&0&<mac>_C00000000",
        ),
    ];
    for (line, want) in cases {
        let (out, removed) = scrub(line);
        assert_eq!(out, want, "{line:?}");
        assert_eq!(removed.hardware_addresses, 1, "{line:?}");
    }
    for kept in [
        "cat: Bluetooth link at 14074000 Hz and 10368100000 Hz, crash at 0x7ff6a1b2c3d4, \
         error 0x8007048F, build a1b2c3d4e5f6a7b8, commit 0123456789abcdef0123456789abcdef01234567, \
         SPP {00001101-0000-1000-8000-00805F9B34FB}",
        "decode: hash 3f2a9c1b7e44 seen",
        "audio: 001a7dda7113 is twelve hex digits in a line about something else",
    ] {
        let (out, removed) = scrub(kept);
        assert_eq!(out, kept);
        assert_eq!(removed.hardware_addresses, 0, "{kept:?}");
    }
}

/// A device Settings names that is part of a longer device's name masks the whole longer name
/// where the log quotes it or lists it, so nothing around the Settings name is left; a Settings
/// name standing on its own is still masked, and a mask is never masked again.
#[test]
fn a_settings_device_inside_a_longer_device_name_masks_the_whole_name() {
    let mut id = identity();
    id.devices = vec!["Speakers".into(), "Qzxbuds Pro".into(), "speakers".into()];
    let cases = [
        (
            "audio: radio loop starting (in \"pulse\", out \"Speakers (Qzxtek(R) Audio)\")",
            "audio: radio loop starting (in \"pulse\", out \"<device-1: speakers>\")",
        ),
        (
            "audio: capture opened on \"Janeqzx’s Qzxbuds Pro\" (launch)",
            "audio: capture opened on \"<device-1>\" (launch)",
        ),
        (
            "audio: sound card failed to open: audio output device \"Qzx Desk\" is not available. \
             The audio backend offered 2 output device(s) when opening: Bobqzx's Qzxbuds Pro, \
             Speakers (Bobqzx Dock). If it is on the menu",
            "audio: sound card failed to open: audio output device \"<device-1>\" is not available. \
             The audio backend offered 2 output device(s) when opening: <device-2>, \
             <device-3: speakers>. If it is on the menu",
        ),
        (
            "audio: a later writer: Qzxbuds Pro went quiet, then speakers too",
            "audio: a later writer: <device-1> went quiet, then <device-2: speakers> too",
        ),
    ];
    for (line, want) in cases {
        let mut s = Scrubber::new(&id, false);
        assert_eq!(s.scrub(line), want, "{line:?}");
    }
}

/// A work OneDrive folder that ends a path, followed by the error about it, loses only the
/// company: the name ends at a `:` (which no Windows folder name holds), and the error stays.
#[test]
fn a_onedrive_company_ends_before_the_error_after_it() {
    let (out, removed) = scrub(
        "logbook: folder C:\\Users\\qzxacct\\OneDrive - Qzxcorp Ltd: Access is denied. (os error 5)",
    );
    assert_eq!(
        out,
        "logbook: folder ~\\OneDrive - <org>: Access is denied. (os error 5)"
    );
    assert_eq!(removed.user_paths, 2, "{removed:?}");
}

/// A Mac's work OneDrive folder (`~/Library/CloudStorage/OneDrive-<Company>`) loses its company
/// too; the personal one (`OneDrive-Personal`) stays as written.
#[test]
fn a_macs_onedrive_company_becomes_org() {
    let cases = [
        (
            "logbook: imported /Users/qzxacct/Library/CloudStorage/OneDrive-Qzxcorp Widgets/log.adi",
            "logbook: imported ~/Library/CloudStorage/OneDrive-<org>/log.adi",
        ),
        (
            "logbook: path \"/Users/qzxacct/Library/CloudStorage/OneDrive-Qzxcorp\" kept",
            "logbook: path \"~/Library/CloudStorage/OneDrive-<org>\" kept",
        ),
        (
            "logbook: imported /Users/qzxacct/Library/CloudStorage/OneDrive-Personal/log.adi",
            "logbook: imported ~/Library/CloudStorage/OneDrive-Personal/log.adi",
        ),
    ];
    for (line, want) in cases {
        let (out, _) = scrub(line);
        assert_eq!(out, want, "{line:?}");
    }
}

/// In a line about Bluetooth, twelve digits that are a frequency in hertz stay; an address
/// made of digits only, or with letters, is still masked.
#[test]
fn a_frequency_in_a_bluetooth_line_stays_and_addresses_are_still_masked() {
    let kept = "cat: Bluetooth adapter ok; 122250100000 Hz and 122250100000 hz";
    let (out, removed) = scrub(kept);
    assert_eq!(out, kept);
    assert_eq!(removed.hardware_addresses, 0);
    let (out, removed) =
        scrub("cat: Bluetooth adapter ok; link to 001122334455, id 0a1b2c3d4e5f, 122250100000 Hz");
    assert_eq!(
        out,
        "cat: Bluetooth adapter ok; link to <mac>, id <mac>, 122250100000 Hz"
    );
    assert_eq!(removed.hardware_addresses, 2);
}

/// A Mac's own network name (`<Name>s-MacBook-Pro.local`) becomes `<host>`; other `.local`
/// names on the station's network (a radio, a small computer) stay, as before.
#[test]
fn a_macs_local_name_becomes_host() {
    let cases = [
        (
            "cat: TCI (Testpersons-MacBook-Pro.local:40001): connected",
            "cat: TCI (<host>:40001): connected",
        ),
        (
            "cat: Icom LAN radio at Qzxpersons-iMac.local did not answer",
            "cat: Icom LAN radio at <host> did not answer",
        ),
        (
            "remote: station Testpersons-MacBook-Air.local. answered",
            "remote: station <host>. answered",
        ),
        (
            "cat: TCI (flex-6600.local:40001): connected",
            "cat: TCI (flex-6600.local:40001): connected",
        ),
        (
            "cat: rigctld at raspberrypi.local:4532",
            "cat: rigctld at raspberrypi.local:4532",
        ),
    ];
    for (line, want) in cases {
        let (out, _) = scrub(line);
        assert_eq!(out, want, "{line:?}");
    }
    let (_, removed) = scrub("cat: TCI (Testpersons-MacBook-Pro.local:40001)");
    assert_eq!(removed.user_paths, 1, "{removed:?}");
}

/// A company name with an apostrophe in it (`O'Brien…`, `…'s Hospital`) becomes `<org>` whole,
/// on Windows and on a Mac, with a straight or a typographic apostrophe, and an error after the
/// folder still stays. A `'` never ends the name, so in a path in single quotes (nothing writes
/// one) `<org>` also takes the text after the closing quote: an over-scrub, never a leak.
#[test]
fn a_onedrive_company_with_an_apostrophe_becomes_org_whole() {
    let cases = [
        (
            "logbook: C:\\Users\\qzxacct\\OneDrive - O'Brienqzx Holdings\\log.adi could not be read",
            "logbook: ~\\OneDrive - <org>\\log.adi could not be read",
        ),
        (
            "logbook: C:\\Users\\qzxacct\\OneDrive - Qzxkids's Hospital of Qzxville\\log.adi",
            "logbook: ~\\OneDrive - <org>\\log.adi",
        ),
        (
            "logbook: C:\\Users\\qzxacct\\OneDrive - Qzxkids’s Hospital\\log.adi",
            "logbook: ~\\OneDrive - <org>\\log.adi",
        ),
        (
            "logbook: folder C:\\Users\\qzxacct\\OneDrive - O'Brienqzx Holdings: Access is denied. (os error 5)",
            "logbook: folder ~\\OneDrive - <org>: Access is denied. (os error 5)",
        ),
        (
            "logbook: path 'C:\\Users\\qzxacct\\OneDrive - Qzxcorp' kept, 'C:\\Users\\qzxacct\\OneDrive - Qzxcorp'.",
            "logbook: path '~\\OneDrive - <org>\\OneDrive - <org>",
        ),
        (
            "logbook: imported /Users/qzxacct/Library/CloudStorage/OneDrive-O'Brienqzx Holdings/log.adi",
            "logbook: imported ~/Library/CloudStorage/OneDrive-<org>/log.adi",
        ),
        (
            "logbook: imported /Users/qzxacct/Library/CloudStorage/OneDrive-Qzxkids’s Hospital/log.adi",
            "logbook: imported ~/Library/CloudStorage/OneDrive-<org>/log.adi",
        ),
        (
            "logbook: path '/Users/qzxacct/Library/CloudStorage/OneDrive-Qzxcorp' kept",
            "logbook: path '~/Library/CloudStorage/OneDrive-<org>",
        ),
    ];
    for (line, want) in cases {
        let (out, _) = scrub(line);
        assert_eq!(out, want, "{line:?}");
    }
}

/// An apostrophe that ends a word in the company name (`Teachers' Union`, `Smiths' Ltd`) does
/// not end the name either: the whole company becomes `<org>`, on Windows and on a Mac.
#[test]
fn a_onedrive_company_with_a_trailing_apostrophe_becomes_org_whole() {
    let cases = [
        (
            "logbook: C:\\Users\\qzxacct\\OneDrive - Teachersqzx' Union of Zedqzx\\log.adi",
            "logbook: ~\\OneDrive - <org>\\log.adi",
        ),
        (
            "logbook: C:\\Users\\qzxacct\\OneDrive - Smithsqzx' Ltd",
            "logbook: ~\\OneDrive - <org>",
        ),
        (
            "logbook: folder C:\\Users\\qzxacct\\OneDrive - Smithsqzx' Ltd: Access is denied. (os error 5)",
            "logbook: folder ~\\OneDrive - <org>: Access is denied. (os error 5)",
        ),
        (
            "logbook: C:\\Users\\qzxacct\\OneDrive - Teachersqzx’ Union\\log.adi",
            "logbook: ~\\OneDrive - <org>\\log.adi",
        ),
        (
            "logbook: imported /Users/qzxacct/Library/CloudStorage/OneDrive-Teachersqzx' Union/log.adi",
            "logbook: imported ~/Library/CloudStorage/OneDrive-<org>/log.adi",
        ),
        (
            "logbook: /Users/qzxacct/Library/CloudStorage/OneDrive-Teachersqzx' Union of Zedqzx: x",
            "logbook: ~/Library/CloudStorage/OneDrive-<org>: x",
        ),
    ];
    for (line, want) in cases {
        let (out, _) = scrub(line);
        assert_eq!(out, want, "{line:?}");
    }
}

/// Only the masks the scrubber itself writes shield a Settings name from being masked again;
/// text in the log that merely starts with `<device` does not.
#[test]
fn literal_device_text_in_the_log_does_not_shield_a_settings_name() {
    let mut id = identity();
    id.devices = vec!["Qzxbuds Pro".into(), "headset".into()];
    let cases = [
        (
            "audio: weird <device list: Qzxbuds Pro, Qzxdesk> end",
            "audio: weird <device list: <device-1>, Qzxdesk> end",
        ),
        (
            "audio: Vec<device::Info { name: Qzxbuds Pro }> end",
            "audio: Vec<device::Info { name: <device-1> }> end",
        ),
        (
            "audio: radio loop starting (in \"pulse\", out \"Qzx Gaming Headset\"), then headset",
            "audio: radio loop starting (in \"pulse\", out \"<device-1: headset>\"), then <device-2: headset>",
        ),
    ];
    for (line, want) in cases {
        let mut s = Scrubber::new(&id, false);
        assert_eq!(s.scrub(line), want, "{line:?}");
    }
}

/// Every kind a device name can be given is on the list that tells the scrubber's own masks
/// apart, so none of its masks is ever masked again.
#[test]
fn every_device_kind_is_a_known_mask() {
    let names = [
        "Qzx Hands-Free AG Audio",
        "Qzx Bluetooth Stereo",
        "Qzx Virtual Cable",
        "Qzx USB Audio CODEC",
        "Qzx Audio Codec",
        "Qzx Headset",
        "Qzx Headphones",
        "Qzx USB Audio",
        "Qzx HDMI",
        "Qzx Speakers",
        "Qzx Microphone",
    ];
    let mut kinds: Vec<&str> = names.iter().filter_map(|n| device_kind(n)).collect();
    assert_eq!(kinds.len(), names.len());
    for kind in &kinds {
        assert!(is_device_mask(&format!("<device-1: {kind}>")), "{kind}");
    }
    kinds.sort_unstable();
    kinds.dedup();
    assert_eq!(kinds.len(), DEVICE_KINDS.len(), "one name per kind");
    assert!(is_device_mask("<device-1>") && is_device_mask("<system default>"));
    assert!(!is_device_mask("<device list: Qzx>") && !is_device_mask("<device-1: Qzx>"));
}

/// A Linux ALSA PCM name keeps its plugin and its card's and device's ids (`plughw:CARD=CODEC,DEV=0`,
/// `hw:1,0`): the driver gives them, from the card's chip or its USB product name, and Linux audio
/// faults turn on exactly which plugin and which card. They stay wherever the log names a device,
/// and Settings holding one does not make it a name to mask.
#[test]
fn an_alsa_pcm_name_keeps_its_plugin_and_card_and_device_ids() {
    let mut s = settings_with_radio();
    s.audio_in = "plughw:CARD=CODEC,DEV=0".into();
    s.audio_out = "dmix:CARD=CODEC,DEV=0".into();
    s.monitor_device = "sysdefault:CARD=CODEC".into();
    s.radios[0].audio_in = "hw:1,0".into();
    s.radios[0].audio_out = "hw:CARD=Generic_1,DEV=3".into();
    let devices = settings_devices(&s);
    assert!(devices.is_empty(), "{devices:?}");
    let mut id = identity();
    id.devices = devices;
    for line in [
        "audio: capture opened on \"plughw:CARD=CODEC,DEV=0\" (launch)",
        "audio: capture FAILED to open on \"plughw:CARD=CODEC,DEV=0\": audio input device \
         \"plughw:CARD=CODEC,DEV=0\" is not available. The audio backend offered 4 input device(s) \
         when opening: default, pipewire, hw:CARD=CODEC,DEV=0, sysdefault:CARD=CODEC. If it is on \
         the menu but not in that list",
        "audio: radio loop starting (in \"hw:1,0\", out \"dmix:CARD=CODEC,DEV=0\")",
        "audio: capture on \"hw:CARD=Generic_1,DEV=3\" delivered nothing for 10 s — reopening (attempt 2)",
        "audio: sound card failed to open: audio output device \"sysdefault:CARD=CODEC\" is not \
         available. The audio backend offered 2 output device(s) when opening: hw:1,0, \
         dsnoop:CARD=CODEC,DEV=0. If it is on the menu",
        "audio: a later writer: plughw:CARD=CODEC,DEV=0 went quiet",
    ] {
        let mut sc = Scrubber::new(&id, false);
        assert_eq!(sc.scrub(line), line);
        assert_eq!(sc.removed.hardware_addresses, 0, "{line:?}");
    }
}

/// A name from Settings stays masked where it stands inside an ALSA PCM name (as its card id) and
/// where an ALSA PCM name stands inside a longer device name: only the plugin and the ids the
/// driver gives are kept.
#[test]
fn a_settings_name_inside_an_alsa_pcm_name_is_still_masked() {
    let mut s = settings_with_radio();
    s.audio_in = "plughw:CARD=CODEC,DEV=0".into();
    s.voice_mic_device = "QzxJanePods".into();
    let mut id = identity();
    id.devices = settings_devices(&s);
    assert_eq!(id.devices, vec!["QzxJanePods".to_string()]);
    let cases = [
        (
            "audio: capture opened on \"plughw:CARD=QzxJanePods,DEV=0\" (launch)",
            "audio: capture opened on \"plughw:CARD=<device-1>,DEV=0\" (launch)",
        ),
        (
            "audio: sound card failed to open: audio output device \"hw:CARD=CODEC,DEV=0\" is not \
             available. The audio backend offered 2 output device(s) when opening: \
             hw:CARD=QzxJanePods,DEV=0, plughw:CARD=CODEC,DEV=0. If it is on the menu",
            "audio: sound card failed to open: audio output device \"hw:CARD=CODEC,DEV=0\" is not \
             available. The audio backend offered 2 output device(s) when opening: \
             hw:CARD=<device-1>,DEV=0, plughw:CARD=CODEC,DEV=0. If it is on the menu",
        ),
        (
            "audio: capture opened on \"Janeqzx Headset (plughw:CARD=Device,DEV=0)\" (launch)",
            "audio: capture opened on \"<device-1: headset>\" (launch)",
        ),
    ];
    for (line, want) in cases {
        let mut sc = Scrubber::new(&id, false);
        assert_eq!(sc.scrub(line), want, "{line:?}");
        assert_eq!(sc.removed.hardware_addresses, 1, "{line:?}");
    }
}

/// Each distinct device name in one report gets its own number, the way callsigns do, so a
/// helper can still tell the same device from another one: Windows renumbering a device
/// (`2- USB Audio CODEC` → `3- USB Audio CODEC`) or two rigs' codecs read as two devices, and a
/// device named twice (quoted, offered, or from Settings, on any line) keeps its number. The
/// number comes from the order the scrubber meets the names in, never from the names.
#[test]
fn each_distinct_device_name_gets_its_own_number() {
    let mut id = identity();
    id.devices = vec!["Microphone (Realtek(R) Audio)".into()];
    let mut sc = Scrubber::new(&id, false);
    let text = "audio: capture FAILED to open on \"Microphone (2- USB Audio CODEC)\": audio input \
                device \"Microphone (2- USB Audio CODEC)\" is not available. The audio backend \
                offered 2 input device(s) when opening: Microphone (3- USB Audio CODEC), \
                Microphone (Realtek(R) Audio). If it is on the menu but not in that list, the \
                backend dropped it. \"Microphone (3- USB Audio CODEC)\" looks like the same device \
                under a new Windows number\n\
                audio: capture opened on \"Microphone (3- USB Audio CODEC)\" (launch)\n\
                audio: a later writer: Microphone (Realtek(R) Audio) went quiet";
    let want = "audio: capture FAILED to open on \"<device-1: USB audio codec>\": audio input \
                device \"<device-1: USB audio codec>\" is not available. The audio backend \
                offered 2 input device(s) when opening: <device-2: USB audio codec>, \
                <device-3: microphone>. If it is on the menu but not in that list, the \
                backend dropped it. \"<device-2: USB audio codec>\" looks like the same device \
                under a new Windows number\n\
                audio: capture opened on \"<device-2: USB audio codec>\" (launch)\n\
                audio: a later writer: <device-3: microphone> went quiet";
    assert_eq!(sc.scrub(text), want);
    assert_eq!(sc.removed.hardware_addresses, 7, "{:?}", sc.removed);
    for mask in ["<device-1>", "<device-12: headset>", "<system default>"] {
        assert!(is_device_mask(mask), "{mask}");
    }
    for text in [
        "<device>",
        "<device-: headset>",
        "<device-x>",
        "<device-1: Qzx>",
        "<device-1 list>",
    ] {
        assert!(!is_device_mask(text), "{text}");
    }
}

/// The refusal half of [`is_alsa_pcm`]: a name that only looks like an ALSA PCM name (a space,
/// a Bluetooth address, an uppercase plugin, an empty argument, a quote, a `:` inside an id) is
/// a device name like any other and is masked whole, quoted in a log line and in the list the
/// backend offered, with no help from Settings.
#[test]
fn a_name_that_only_looks_like_an_alsa_pcm_name_is_masked_whole() {
    let id = identity();
    assert!(id.devices.is_empty());
    for (quoted, offered, mask) in [
        (
            "plughw:CARD=Bobqzx Headset,DEV=0",
            "plughw:CARD=Bobqzx Headset,DEV=0",
            "<device-1: headset>",
        ),
        (
            "bluealsa:DEV=00:1A:7D:DA:71:13,PROFILE=a2dp",
            "bluealsa:DEV=00:1A:7D:DA:71:13,PROFILE=a2dp",
            "<device-1>",
        ),
        ("Bobqzx:Phone", "Bobqzx:Phone", "<device-1>"),
        ("bobqzx phone:0", "bobqzx phone:0", "<device-1>"),
        ("hw:", "hw:", "<device-1>"),
        ("x:\\\"Bobqzx\\\"", "x:\"Bobqzx\"", "<device-1>"),
        (
            "plughw:CARD=Bobqzx:Phone,DEV=0",
            "plughw:CARD=Bobqzx:Phone,DEV=0",
            "<device-1>",
        ),
    ] {
        let line = format!("audio: capture opened on \"{quoted}\" (launch)");
        let mut sc = Scrubber::new(&id, false);
        assert_eq!(
            sc.scrub(&line),
            format!("audio: capture opened on \"{mask}\" (launch)"),
            "{line:?}"
        );
        assert_eq!(sc.removed.hardware_addresses, 1, "{line:?}");
        let line = format!(
            "audio: sound card failed to open: audio input device \"default\" is not available. \
             The audio backend offered 2 input device(s) when opening: {offered}, default. If it \
             is on the menu"
        );
        let mut sc = Scrubber::new(&id, false);
        assert_eq!(
            sc.scrub(&line),
            format!(
                "audio: sound card failed to open: audio input device \"default\" is not \
                 available. The audio backend offered 2 input device(s) when opening: {mask}, \
                 default. If it is on the menu"
            ),
            "{line:?}"
        );
        assert_eq!(sc.removed.hardware_addresses, 1, "{line:?}");
    }
}

/// The line that says why the CAT helper (rigctld) exited carries Hamlib's own last words, which
/// can name the serial port by a link holding the adapter's serial number and a path in the home
/// folder. A report keeps the reason and masks both.
#[test]
fn a_rigctld_exit_line_keeps_its_reason_and_masks_the_port_and_home() {
    let (out, _) = scrub(
        "2026-12-20 14:39:31Z  WARN   proc: rigctld (pid 4120) exited on its own: exit code 1; \
         its last words: serial_open: Unable to open \
         /dev/serial/by-id/usb-FTDI_FT232R_USB_UART_FAKESN31-if00-port0 - Permission denied \
         | rig_open: error = IO error | reading /home/qzxacct/.hamlib_settings",
    );
    assert!(!out.contains("FAKESN31"), "serial number kept: {out}");
    assert!(!out.contains("qzxacct"), "account kept: {out}");
    assert!(
        out.contains("rigctld (pid 4120) exited on its own: exit code 1; its last words:"),
        "{out}"
    );
}
