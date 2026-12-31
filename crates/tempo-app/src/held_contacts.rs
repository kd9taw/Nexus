//! Contacts other programs log while no log is open: kept on disk, and logged once one is.
//!
//! When the folder the log is kept in is missing at the start, Nexus asks before it opens any log.
//! WSJT-X, a contest logger or FreeDV may log a contact while the question is on screen, and it
//! sends each contact once. So the question listens on the same ports the station would
//! ([`listen`]), writes each datagram that carries a contact to one file, and the next start with a
//! log open reads the file back through the station's own doors ([`log_them`]): the same checks,
//! the same duplicate rule, the same words on the connection log.
//!
//! RECEIVE ONLY, like the doors themselves: nothing here answers, keys or changes a setting.
//!
//! **Who is heard** is what the station would hear: the contact port as its settings say
//! ([`crate::log_intake::wanted`], [`Admission`]), and in companion mode the companion's own
//! address, this computer only. **How much**: a datagram is bounded as the station bounds it, and
//! the file by [`MOST`].

use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::net::{SocketAddr, UdpSocket};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tempo_net::freedv::{read_log_datagram, LogIntake, MAX_DATAGRAM};
use tempo_net::log_intake::{read_datagram, Intake};
use tempo_net::wsjtx::{parse_inbound, Inbound};

use crate::dto::SourceKind;
use crate::engine::{engine_lock, Engine};
use crate::freedv::Note;
use crate::log_intake::{self, Admission, Gate};
use crate::settings::Settings;

/// The file the contacts wait in, beside the default profile's settings: every window of this
/// computer's Nexus finds it, and it is never in the log's own folder, which is the one missing.
pub const FILE_NAME: &str = "contacts-waiting.jsonl";
/// Where the ones that could not be logged are kept, so that none is dropped.
pub const NOT_LOGGED: &str = "contacts-not-logged.jsonl";
/// The most the file grows to: tens of thousands of contacts.
const MOST: u64 = 32 * 1024 * 1024;

/// Which door a contact came to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Door {
    Contact,
    Companion,
}

/// One datagram, as the file keeps it: a line of JSON.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Waiting {
    door: Door,
    from: SocketAddr,
    /// The datagram's bytes, in hex.
    bytes: String,
}

fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn from_hex(s: &str) -> Option<Vec<u8>> {
    if !s.len().is_multiple_of(2) {
        return None;
    }
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(s.get(i..i + 2)?, 16).ok())
        .collect()
}

/// Whether the datagram carries a contact the station would read at that door.
fn carries_a_contact(door: Door, bytes: &[u8], from: SocketAddr) -> bool {
    match door {
        Door::Contact => {
            matches!(read_log_datagram(bytes), LogIntake::Contact(_))
                || matches!(read_datagram(bytes), Intake::Contacts { .. })
        }
        Door::Companion => {
            from.ip().is_loopback()
                && matches!(parse_inbound(bytes), Some(Inbound::LoggedAdif { id, .. })
                    if !tempo_net::is_nexus_id(&id))
        }
    }
}

/// Keep one datagram, on disk before this returns. `Ok(true)` when it carried a contact.
fn keep(path: &Path, door: Door, from: SocketAddr, bytes: &[u8]) -> std::io::Result<bool> {
    if !carries_a_contact(door, bytes, from) {
        return Ok(false);
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let mut file: File = OpenOptions::new()
        .create(true)
        .read(true)
        .append(true)
        .open(path)?;
    let len = file.metadata()?.len();
    if len >= MOST {
        return Err(std::io::Error::other("too many contacts are waiting"));
    }
    // A line cut off by a power cut or a full disk is ended here, or this one would be lost with it.
    let mut last = [b'\n'];
    if len > 0 {
        file.seek(SeekFrom::End(-1))?;
        file.read_exact(&mut last)?;
    }
    let start = if last == [b'\n'] { "" } else { "\n" };
    let line = serde_json::to_string(&Waiting {
        door,
        from,
        bytes: to_hex(bytes),
    })?;
    // One write, so a line another window adds never lands inside this one.
    file.write_all(format!("{start}{line}\n").as_bytes())?;
    file.sync_data()?;
    Ok(true)
}

/// The lines of a file of waiting contacts, as bytes: one that is no text is still only one line.
fn lines_of(file: &[u8]) -> Vec<&[u8]> {
    file.split(|b| *b == b'\n')
        .filter(|l| !l.trim_ascii().is_empty())
        .collect()
}

/// How many contacts wait in `path` already, kept by an earlier question that got no answer.
pub fn waiting(path: &Path) -> usize {
    [path.with_extension("taking"), path.to_path_buf()]
        .iter()
        .filter_map(|p| std::fs::read(p).ok())
        .map(|file| {
            lines_of(&file)
                .iter()
                .filter(|l| serde_json::from_slice::<Waiting>(l).is_ok())
                .count()
        })
        .sum()
}

/// Listen where the station would for the contacts other programs log, keeping each in `path`,
/// until `stop`. `kept` counts them. A port another program or another window of Nexus holds is
/// left to it, as the station leaves it.
pub fn listen(
    path: &Path,
    s: &Settings,
    stop: &Arc<AtomicBool>,
    kept: &Arc<std::sync::atomic::AtomicUsize>,
) -> Vec<std::thread::JoinHandle<()>> {
    let mut doors: Vec<(Door, std::io::Result<UdpSocket>)> = Vec::new();
    if let Ok(Some((port, lan))) = log_intake::wanted(s) {
        doors.push((
            Door::Contact,
            if lan {
                log_intake::bind_lan(port)
            } else {
                crate::freedv::bind_log(port)
            },
        ));
    }
    if s.source == SourceKind::Companion {
        doors.push((Door::Companion, UdpSocket::bind(s.companion_addr.trim())));
    }
    let admission = Admission::of(s);
    let mut running = Vec::new();
    for (door, sock) in doors {
        let sock = match sock {
            Ok(sock) => sock,
            Err(e) => {
                tempo_core::applog::warn(
                    "logbook",
                    &format!("contacts from other programs are not kept meanwhile ({door:?}): {e}"),
                );
                continue;
            }
        };
        let (path, stop, kept, admission) = (
            path.to_path_buf(),
            Arc::clone(stop),
            Arc::clone(kept),
            admission.clone(),
        );
        running.push(std::thread::spawn(move || {
            let _ = sock.set_read_timeout(Some(Duration::from_millis(200)));
            let mut buf = vec![0u8; MAX_DATAGRAM + 1];
            // Stopped only once nothing is waiting in the socket.
            loop {
                let Ok((n, from)) = sock.recv_from(&mut buf) else {
                    if stop.load(Ordering::SeqCst) {
                        break;
                    }
                    continue;
                };
                if n > MAX_DATAGRAM
                    || (door == Door::Contact && admission.admits(from.ip()).is_err())
                {
                    continue;
                }
                match keep(&path, door, from, &buf[..n]) {
                    Ok(true) => {
                        kept.fetch_add(1, Ordering::SeqCst);
                    }
                    Ok(false) => {}
                    Err(e) => tempo_core::applog::error(
                        "logbook",
                        &format!("a contact from another program could not be kept: {e}"),
                    ),
                }
            }
        }));
    }
    running
}

/// Log the contacts waiting in `path` into the log now open, each through the station's own door,
/// and take the file away once the log has them on disk. One the log already holds is not added
/// again, so a start cut off half way does no harm. The ones refused or failed are kept in
/// [`NOT_LOGGED`]. How many datagrams it read.
pub fn log_them(
    engine: &Mutex<Engine>,
    path: &Path,
    freedv_note: &Note,
    note: &Note,
) -> std::io::Result<usize> {
    let taking = path.with_extension("taking");
    if !path.exists() && !taking.exists() {
        return Ok(0);
    }
    // One window logs them; another that starts beside it leaves them to it.
    let lock = File::create(path.with_extension("lock"))?;
    if lock.try_lock().is_err() {
        return Ok(0);
    }
    let mut read = 0;
    // What an earlier start took up and did not finish, then what waits now: taken by a rename,
    // so a contact kept meanwhile starts a file of its own.
    loop {
        if !taking.exists() {
            match std::fs::rename(path, &taking) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(read),
                Err(e) => return Err(e),
            }
        }
        read += log_file(
            engine,
            &taking,
            &path.with_file_name(NOT_LOGGED),
            freedv_note,
            note,
        )?;
        if taking.exists() {
            // Not on disk yet: they stay, and the next start logs what the log still lacks.
            return Ok(read);
        }
    }
}

/// [`log_them`] for the one file it took up; it takes the file away once the log is on disk.
fn log_file(
    engine: &Mutex<Engine>,
    taking: &Path,
    aside: &Path,
    freedv_note: &Note,
    note: &Note,
) -> std::io::Result<usize> {
    let file = std::fs::read(taking)?;
    let failed = Arc::new(AtomicBool::new(false));
    let listening = |to: &Note| -> Note {
        let (to, failed) = (Arc::clone(to), Arc::clone(&failed));
        Arc::new(move |level: &'static str, line: String| {
            if level == "error" {
                failed.store(true, Ordering::SeqCst);
            }
            to(level, line);
        })
    };
    let (freedv_note, note) = (listening(freedv_note), listening(note));
    let lines = lines_of(&file);
    let mut not_logged = std::collections::BTreeSet::new();
    let mut gate = Gate::new();
    for (at, line) in lines.iter().enumerate() {
        let datagram = serde_json::from_slice::<Waiting>(line)
            .ok()
            .and_then(|w| Some((w.door, w.from, from_hex(&w.bytes)?)));
        match datagram {
            Some((Door::Contact, from, bytes)) => {
                gate.rested();
                log_intake::take_datagram(engine, &bytes, from, &mut gate, &freedv_note, &note);
            }
            Some((Door::Companion, _, bytes)) => {
                if let Some(Inbound::LoggedAdif { adif, .. }) = parse_inbound(&bytes) {
                    for made in log_intake::take_companion_adif(engine, &adif) {
                        if let Err(why) = made {
                            note("error", why);
                        }
                    }
                }
            }
            None => {
                not_logged.insert(at);
            }
        }
        if at + 1 == lines.len() {
            // A WSJT-X contact whose fuller second datagram never came.
            let late = std::time::Instant::now() + log_intake::HOLD;
            log_intake::flush_held(engine, &mut gate, &note, late);
        }
        if failed.swap(false, Ordering::SeqCst) {
            // The one before it may be the one that failed: WSJT-X's first datagram waits for its
            // second. Kept twice is better than not at all.
            not_logged.extend([at.saturating_sub(1), at]);
        }
    }
    let unsaved = engine_lock(engine).log_unsaved();
    // A `log.adi` whose folder is away has them kept on this computer: were they left here too, the
    // next start would log again one deleted since.
    if !unsaved.wait(crate::logstore::DURABLE_WAIT).saved() && !unsaved.kept() {
        return Ok(lines.len());
    }
    if !not_logged.is_empty() {
        let mut out = OpenOptions::new().create(true).append(true).open(aside)?;
        for at in &not_logged {
            out.write_all(&[lines[*at], b"\n"].concat())?;
        }
        out.sync_data()?;
        tempo_core::keep_aside::note_kept("contactsNotLogged", aside);
        tempo_core::applog::warn(
            "logbook",
            &format!(
                "not every contact other programs sent while no log was open could be logged; \
                 the ones to look at are kept in {}",
                aside.display()
            ),
        );
    }
    std::fs::remove_file(taking)?;
    Ok(lines.len())
}

#[cfg(test)]
mod tests;
