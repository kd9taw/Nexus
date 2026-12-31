//! Contacts sent by other programs while no log is open, over real sockets and a real file.

use super::*;
use crate::test_util::StoredLog;
use std::sync::atomic::AtomicUsize;
use std::time::Instant;
use tempo_net::wsjtx::{encode_heartbeat, encode_logged_adif, encode_qso_logged, QsoLogged};

/// 2026-10-14 01:02:03 UTC.
const WHEN: i64 = 1_791_939_723;

struct Folder(std::path::PathBuf);
impl Folder {
    fn new(tag: &str) -> Folder {
        let dir = std::env::temp_dir().join(format!(
            "nexus-held-{tag}-{}-{:?}",
            std::process::id(),
            Instant::now()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        Folder(dir)
    }
    fn file(&self) -> std::path::PathBuf {
        self.0.join(FILE_NAME)
    }
}
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn silent() -> Note {
    Arc::new(|_, _| {})
}

fn ft8_at(call: &str, unix: i64) -> String {
    let (d, t) = tempo_net::log_intake::adif_time(unix).unwrap();
    format!(
        "<CALL:{}>{call}<QSO_DATE:8>{d}<TIME_ON:6>{t}<BAND:3>20m<MODE:3>FT8<FREQ:9>14.075500<EOR>",
        call.len()
    )
}

fn type5(call: &str) -> Vec<u8> {
    encode_qso_logged(
        "WSJT-X",
        &QsoLogged {
            time_off: WHEN + 60,
            time_on: WHEN,
            dx_call: call,
            dx_grid: "FN42",
            tx_freq: 14_075_500,
            mode: "FT8",
            my_call: "K2DEF",
            my_grid: "FN31",
            ..Default::default()
        },
    )
}

fn local() -> SocketAddr {
    "127.0.0.1:50000".parse().unwrap()
}

fn station() -> Mutex<Engine> {
    Mutex::new(Engine::new("K2DEF", "FN31", 0))
}

fn calls(e: &Mutex<Engine>) -> Vec<String> {
    let mut c: Vec<String> = e.stored_log().iter().map(|r| r.call.clone()).collect();
    c.sort();
    c
}

/// ⛔ What WSJT-X and a contest logger send while the question is open is on disk before any log
/// is, and in the log once one is open: once each, and the file is gone.
#[test]
fn contacts_sent_while_no_log_is_open_are_logged_once_one_is() {
    let dir = Folder::new("sockets");
    let free = |_| {
        UdpSocket::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port()
    };
    let ports: Vec<u16> = (0..2).map(free).collect();
    let mut s = Settings {
        freedv_log: true,
        freedv_log_port: ports[0],
        companion_addr: format!("127.0.0.1:{}", ports[1]),
        ..Settings::default()
    };
    s.source = SourceKind::Companion;
    let (stop, kept) = (
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicUsize::new(0)),
    );
    let running = listen(&dir.file(), &s, &stop, &kept);
    assert_eq!(running.len(), 2, "both ports are listened on");
    let from = UdpSocket::bind("127.0.0.1:0").unwrap();
    let send = |port: u16, bytes: &[u8]| {
        from.send_to(bytes, ("127.0.0.1", port)).unwrap();
    };
    send(ports[0], &encode_heartbeat("WSJT-X", 3, "3.0", ""));
    send(ports[0], ft8_at("W1AAA", WHEN).as_bytes());
    send(ports[0], &type5("W2BBB"));
    send(
        ports[1],
        &encode_logged_adif("WSJT-X", &ft8_at("W3CCC", WHEN + 600)),
    );
    let until = Instant::now() + Duration::from_secs(10);
    while kept.load(Ordering::SeqCst) < 3 && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(10));
    }
    stop.store(true, Ordering::SeqCst);
    for t in running {
        t.join().unwrap();
    }
    assert_eq!(kept.load(Ordering::SeqCst), 3, "a heartbeat is no contact");

    let e = station();
    assert_eq!(log_them(&e, &dir.file(), &silent(), &silent()).unwrap(), 3);
    assert_eq!(calls(&e), ["W1AAA", "W2BBB", "W3CCC"]);
    assert!(!dir.file().exists());
    assert_eq!(
        log_them(&e, &dir.file(), &silent(), &silent()).unwrap(),
        0,
        "nothing is left to log twice"
    );
}

/// A start cut off after it logged them, before it took the file away: the next one adds nothing.
/// And WSJT-X's two datagrams for one contact are one contact.
#[test]
fn a_start_cut_off_half_way_logs_none_twice() {
    let dir = Folder::new("twice");
    let file = dir.file();
    for bytes in [
        type5("W2BBB"),
        encode_logged_adif("WSJT-X", &ft8_at("W2BBB", WHEN)),
    ] {
        assert!(keep(&file, Door::Contact, local(), &bytes).unwrap());
    }
    let copy = std::fs::read(&file).unwrap();
    let e = station();
    log_them(&e, &file, &silent(), &silent()).unwrap();
    assert_eq!(calls(&e), ["W2BBB"]);
    std::fs::write(file.with_extension("taking"), &copy).unwrap();
    assert!(keep(
        &file,
        Door::Contact,
        local(),
        ft8_at("W4DDD", WHEN + 900).as_bytes()
    )
    .unwrap());
    log_them(&e, &file, &silent(), &silent()).unwrap();
    assert_eq!(calls(&e), ["W2BBB", "W4DDD"]);
}

/// ⛔ A start cut off BEFORE it logged them: the next one logs them, alone or beside contacts kept
/// since, which never take their place.
#[test]
fn a_start_cut_off_before_it_logged_them_loses_none() {
    for since in [None, Some("W6FFF")] {
        let dir = Folder::new("cut-off");
        let file = dir.file();
        let hold = |call: &str| {
            let bytes = ft8_at(call, WHEN);
            assert!(keep(&file, Door::Contact, local(), bytes.as_bytes()).unwrap());
        };
        hold("W5EEE");
        std::fs::rename(&file, file.with_extension("taking")).unwrap();
        since.into_iter().for_each(hold);
        let e = station();
        log_them(&e, &file, &silent(), &silent()).unwrap();
        let all: Vec<_> = ["W5EEE"].into_iter().chain(since).collect();
        assert_eq!(calls(&e), all);
        assert!(!file.exists() && !file.with_extension("taking").exists());
    }
}

/// More than the port's rate in one go, as an evening's contest is: every one is logged. And one
/// refused (another station's call) is kept in a file of its own, never dropped.
#[test]
fn none_is_dropped_for_the_rate_and_a_refused_one_is_kept() {
    let dir = Folder::new("many");
    let file = dir.file();
    for i in 0..70 {
        let adif = ft8_at(
            &format!("W{}A{}", i % 10, char::from(b'A' + (i / 10) as u8)),
            WHEN + i * 900,
        );
        assert!(keep(&file, Door::Contact, local(), adif.as_bytes()).unwrap());
    }
    let foreign = ft8_at("W9ZZZ", WHEN).replace("<EOR>", "<STATION_CALLSIGN:5>K9XXX<EOR>");
    assert!(keep(&file, Door::Contact, local(), foreign.as_bytes()).unwrap());
    let e = station();
    log_them(&e, &file, &silent(), &silent()).unwrap();
    assert_eq!(calls(&e).len(), 70);
    let aside = std::fs::read_to_string(dir.0.join(NOT_LOGGED)).unwrap();
    assert!(aside.contains(&to_hex(foreign.as_bytes())));
}

/// ⛔ A line cut off by a power cut or a full disk, and bytes that are no text: the contacts before
/// and after are logged, the bad lines are kept aside byte for byte, and the screen is told.
#[test]
fn a_bad_line_never_holds_up_the_contacts_around_it() {
    use std::io::Write;
    let dir = Folder::new("bad-line");
    let file = dir.file();
    let hold = |call: &str, at: i64| {
        let bytes = ft8_at(call, at);
        assert!(keep(&file, Door::Contact, local(), bytes.as_bytes()).unwrap());
    };
    let add = |bytes: &[u8]| {
        let mut f = OpenOptions::new().append(true).open(&file).unwrap();
        f.write_all(bytes).unwrap();
    };
    hold("W1AAA", WHEN);
    add(b"{\"door\":\"contact\",\"from\":\"127.0");
    hold("W2BBB", WHEN + 900);
    add(b"\xff\xfe\n");
    hold("W3CCC", WHEN + 1_800);
    assert_eq!(waiting(&file), 3, "what the question counts");
    let e = station();
    log_them(&e, &file, &silent(), &silent()).unwrap();
    assert_eq!(calls(&e), ["W1AAA", "W2BBB", "W3CCC"]);
    let aside = dir.0.join(NOT_LOGGED);
    assert_eq!(
        std::fs::read(&aside).unwrap(),
        b"{\"door\":\"contact\",\"from\":\"127.0\n\xff\xfe\n",
        "the bad lines, and no good one"
    );
    assert!(!file.exists() && !file.with_extension("taking").exists());
    assert!(
        tempo_core::keep_aside::kept()
            .iter()
            .any(|k| k.path == aside),
        "the screen says so"
    );
}

/// ⛔ The log is in `log.adi` alone, and its folder refuses the contacts that waited: they are kept on
/// this computer with the rest of what waits for that log, and the file that held them goes. Left
/// there, the next start would log again one the operator has deleted since.
#[cfg(unix)]
#[test]
fn a_contact_the_log_has_not_taken_yet_is_not_logged_again_by_the_next_start() {
    use std::os::unix::fs::PermissionsExt;
    let (dir, share, keeps) = (
        Folder::new("refused"),
        Folder::new("share"),
        Folder::new("keeps"),
    );
    let log = share.0.join("log.adi");
    std::fs::write(&log, ft8_at("W1AAA", WHEN - 900)).unwrap();
    let mut e = Engine::new("K2DEF", "FN31", 0);
    e.set_log_path(log.clone());
    let lane = e.log_file_writer().expect("premise: in log.adi alone");
    lane.keep_waiting_in(keeps.0.clone());
    let mode = |d, f| {
        let set = |p: &Path, m| std::fs::set_permissions(p, std::fs::Permissions::from_mode(m));
        set(&share.0, d).and(set(&log, f)).unwrap();
    };
    mode(0o500, 0o400);
    let bytes = ft8_at("W2BBB", WHEN);
    assert!(keep(&dir.file(), Door::Contact, local(), bytes.as_bytes()).unwrap());
    let e = Mutex::new(e);
    log_them(&e, &dir.file(), &silent(), &silent()).unwrap();
    assert_eq!(calls(&e), ["W1AAA", "W2BBB"], "logged");
    assert!(lane.status().pending(), "premise: and refused");
    let kept: String = std::fs::read_dir(&keeps.0)
        .unwrap()
        .map(|f| std::fs::read_to_string(f.unwrap().path()).unwrap())
        .collect();
    assert!(kept.contains("W2BBB"), "kept on this computer");
    assert_eq!(waiting(&dir.file()), 0, "and there alone");
    mode(0o700, 0o600);
}
