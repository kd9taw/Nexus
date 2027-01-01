//! The contest strip's two aids, from the shell's side: the Super Check Partial download and the
//! operator's call-history file. Every rule is `tempo_app::scp`'s or `tempo_app::call_history`'s;
//! this file is the HTTP and the commands.
//!
//! Nothing here holds the Engine lock across I/O. The switches are read through `with_engine`,
//! and the lock is gone before a byte is fetched or read: the radio loop is the only unkey path,
//! and a download takes as long as the network does. Neither aid reaches Remote: these commands
//! are the desktop's alone, and the hosted page never asks for them.

use std::collections::BTreeMap;
use std::io::Read;
use std::path::{Path, PathBuf};

use tauri::State;
use tempo_app::call_history::{self, HistoryMeta};
use tempo_app::scp::{self, Fetcher, Gate, Reply, ScpMeta};

use crate::SharedEngine;

/// Where both aids live: the shared data folder beside the logbook, so every radio window on this
/// PC (and a club's shared folder) reads one list.
fn dir() -> PathBuf {
    crate::shared_data_dir().join("contest-lists")
}

/// One check at a time: a second window's strip mounting mid-download must not start another.
static CHECKING: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// The real GET, for `scp::ensure`. It reads at most one byte past the list's size cap, so a
/// runaway reply costs no more memory than a list can.
struct Http(reqwest::blocking::Client);

impl Fetcher for Http {
    fn get(&self, url: &str, headers: &[(&'static str, String)]) -> Result<Reply, String> {
        let mut req = self.0.get(url);
        for (name, value) in headers {
            req = req.header(*name, value);
        }
        let resp = req.send().map_err(|e| e.to_string())?;
        let header = |name: reqwest::header::HeaderName| {
            resp.headers()
                .get(name)
                .and_then(|v| v.to_str().ok())
                .map(str::to_string)
        };
        let etag = header(reqwest::header::ETAG);
        let last_modified = header(reqwest::header::LAST_MODIFIED);
        let cache_control = header(reqwest::header::CACHE_CONTROL);
        let status = resp.status().as_u16();
        let mut body = Vec::new();
        resp.take(scp::MAX_BYTES as u64 + 1)
            .read_to_end(&mut body)
            .map_err(|e| e.to_string())?;
        Ok(Reply {
            status,
            etag,
            last_modified,
            cache_control,
            body,
        })
    }
}

/// What is held, as the Settings line shows it: the record, with the count read off the file.
fn status_in(dir: &Path) -> ScpMeta {
    let mut meta = scp::read_meta(dir);
    meta.count = scp::load(dir).len();
    meta
}

/// Download the Super Check Partial list, or check for a newer one, when the site's rules allow
/// it now; `manual` is the operator's "Update now". The strip calls this when it mounts with SCP
/// on, which is what downloads the list the first time a contest starts.
#[tauri::command]
pub async fn scp_ensure(state: State<'_, SharedEngine>, manual: bool) -> Result<ScpMeta, String> {
    let (active, auto_update) = crate::with_engine(&state, |eng| {
        let s = eng.settings();
        (s.scp_active(), s.scp_auto_update)
    })
    .await?;
    let gate = Gate {
        active,
        auto_update,
        manual,
    };
    tauri::async_runtime::spawn_blocking(move || {
        let dir = dir();
        let _one = match CHECKING.try_lock() {
            Ok(g) => g,
            Err(std::sync::TryLockError::Poisoned(p)) => p.into_inner(),
            // Another window is already asking: say what is held rather than ask twice.
            Err(std::sync::TryLockError::WouldBlock) => return Ok(status_in(&dir)),
        };
        let client = reqwest::blocking::Client::builder()
            .timeout(std::time::Duration::from_secs(60))
            .build()
            .map_err(|e| e.to_string())?;
        Ok(scp::ensure(
            &Http(client),
            &dir,
            gate,
            crate::now_unix(),
            // The site's rule: "Include a User-Agent header identifying your software and version".
            &propagation::live::user_agent(),
        ))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// What is held of the list, asking the site nothing.
#[tauri::command(async)]
pub fn get_scp_status() -> ScpMeta {
    status_in(&dir())
}

/// The calls, once per strip mount. None while SCP is effectively off: the switch, or Unassisted.
#[tauri::command]
pub async fn get_scp_calls(state: State<'_, SharedEngine>) -> Result<Vec<String>, String> {
    if !crate::with_engine(&state, |eng| eng.settings().scp_active()).await? {
        return Ok(Vec::new());
    }
    tauri::async_runtime::spawn_blocking(|| scp::load(&dir()))
        .await
        .map_err(|e| e.to_string())
}

/// Import a call-history file the operator picked, for one contest. The id is stored as the strip
/// compares it, `FieldDayStatus::event`: canonical, so a blank picker is ARRL Field Day.
#[tauri::command(async)]
pub fn import_call_history(
    text: String,
    file_name: String,
    contest: String,
) -> Result<HistoryMeta, String> {
    let contest = tempo_app::fdevent::canonical_contest(&contest);
    call_history::import(&dir(), &text, &file_name, &contest, crate::now_unix())
}

/// What call history is imported, if any.
#[tauri::command(async)]
pub fn get_call_history_status() -> Option<HistoryMeta> {
    call_history::status(&dir())
}

/// The strip's view of the imported file: which contest it is for, its name, and per call the
/// values it holds. The strip decides what may go into a box; this only reads.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StripHistory {
    contest: String,
    file_name: String,
    entries: BTreeMap<String, BTreeMap<String, String>>,
}

/// The imported call history for the strip; none while it is effectively off.
#[tauri::command]
pub async fn get_call_history(
    state: State<'_, SharedEngine>,
) -> Result<Option<StripHistory>, String> {
    if !crate::with_engine(&state, |eng| eng.settings().call_history_active()).await? {
        return Ok(None);
    }
    tauri::async_runtime::spawn_blocking(|| {
        call_history::load(&dir()).map(|(meta, h)| StripHistory {
            contest: meta.contest,
            file_name: meta.file_name,
            entries: h.entries,
        })
    })
    .await
    .map_err(|e| e.to_string())
}

/// The imported call history and the contest it is bound to, for the band map's predicted
/// multipliers (`read_all_spots`). The spots refresh every few seconds and a file can hold tens
/// of thousands of calls, so it is parsed once per import: the small record beside it is read
/// each time, and only a new import (or a Clear) parses again.
pub fn loaded_history() -> Option<(String, std::sync::Arc<call_history::CallHistory>)> {
    loaded_history_in(&dir())
}

/// [`loaded_history`] from `dir`.
fn loaded_history_in(dir: &Path) -> Option<(String, std::sync::Arc<call_history::CallHistory>)> {
    type Held = Option<(HistoryMeta, std::sync::Arc<call_history::CallHistory>)>;
    static HELD: std::sync::Mutex<Held> = std::sync::Mutex::new(None);
    let meta = call_history::status(dir)?;
    let mut held = HELD
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if let Some((m, h)) = held.as_ref().filter(|(m, _)| *m == meta) {
        return Some((m.contest.clone(), h.clone()));
    }
    let (meta, h) = call_history::load(dir)?;
    let h = std::sync::Arc::new(h);
    *held = Some((meta.clone(), h.clone()));
    Some((meta.contest, h))
}

/// Forget the imported call history: the operator's Clear.
#[tauri::command(async)]
pub fn clear_call_history() -> Result<(), String> {
    call_history::clear(&dir()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    const COMMANDS: [&str; 7] = [
        "scp_ensure",
        "get_scp_status",
        "get_scp_calls",
        "import_call_history",
        "get_call_history_status",
        "get_call_history",
        "clear_call_history",
    ];

    /// The public feeds are told Nexus's real version, a beta's suffix included, from the start of the
    /// station's app; and the three the shell asks itself are asked under the same name as the rest
    /// (`propagation::live`, whose own test reads every other feed).
    #[test]
    fn every_public_feed_the_shell_asks_is_told_nexuss_name() {
        let lib = include_str!("lib.rs");
        let run = &lib[lib.find("\npub fn run() {").expect("run")..];
        let told = run
            .find("propagation::live::set_app_version(osn::app_version());")
            .expect("the version is given");
        assert!(told < run.find("client_mode::requested()").expect("client mode"));
        for (source, from) in [
            (lib, "\nasync fn download_parks("),
            (
                include_str!("contest_lists.rs"),
                "\npub async fn scp_ensure(",
            ),
            (include_str!("freedv_list.rs"), "\npub(crate) fn start() {"),
        ] {
            let body = &source[source.find(from).expect(from)..];
            let body = &body[..body.find("\n}\n").expect("its end")];
            assert!(
                body.contains("propagation::live::user_agent()"),
                "{from} names itself otherwise"
            );
        }
    }

    /// Each command the strip and Settings invoke is DEFINED here and REGISTERED in the handler
    /// list. A name missing from `generate_handler!` fails only at runtime, with nothing at
    /// compile time to catch it, so the list is read from the source.
    #[test]
    fn every_command_the_ui_invokes_is_defined_and_registered() {
        let lib = include_str!("lib.rs");
        let list = lib
            .split_once("tauri::generate_handler![")
            .expect("the handler list")
            .1
            .split_once("])")
            .expect("the end of the handler list")
            .0;
        let api = include_str!("../../ui/src/api.ts");
        let me = include_str!("contest_lists.rs");
        let registered = |name: &str| {
            list.lines()
                .any(|l| l.trim() == format!("contest_lists::{name},"))
        };
        for name in COMMANDS {
            assert!(
                api.contains(&format!("invoke('{name}'")),
                "api.ts never calls {name}"
            );
            assert!(
                me.contains(&format!("fn {name}(")),
                "{name} is not defined here"
            );
            assert!(
                registered(name),
                "{name} is not registered: the UI's call would fail"
            );
        }
        assert!(
            !registered("no_such_command"),
            "control: the reader is reading a real list"
        );
    }

    /// The real fetcher, against a one-shot server on this machine (the site is never contacted):
    /// it sends the headers it is given and hands back the validators and the body.
    #[test]
    fn the_shell_fetcher_sends_its_headers_and_reads_the_validators_back() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let mut req = Vec::new();
            let mut buf = [0u8; 4096];
            while !req.windows(4).any(|w| w == b"\r\n\r\n") {
                let n = s.read(&mut buf).unwrap();
                if n == 0 {
                    break;
                }
                req.extend_from_slice(&buf[..n]);
            }
            s.write_all(
                b"HTTP/1.1 200 OK\r\nETag: \"v9\"\r\nLast-Modified: Fri, 09 Oct 2026 00:03:42 GMT\r\n\
                  Cache-Control: public, max-age=172800\r\nContent-Length: 7\r\nConnection: close\r\n\r\n\
                  K9AAA\r\n",
            )
            .unwrap();
            String::from_utf8_lossy(&req).to_ascii_lowercase()
        });
        let http = Http(
            reqwest::blocking::Client::builder()
                .no_proxy()
                .build()
                .unwrap(),
        );
        let reply = http
            .get(
                &format!("http://{addr}/downloads/MASTER.SCP"),
                &[
                    ("User-Agent", "Nexus/9.9.9".into()),
                    ("If-None-Match", "\"v8\"".into()),
                ],
            )
            .unwrap();
        let req = server.join().unwrap();
        assert!(req.contains("user-agent: nexus/9.9.9"), "{req}");
        assert!(req.contains("if-none-match: \"v8\""), "{req}");
        assert_eq!(reply.status, 200);
        assert_eq!(reply.etag.as_deref(), Some("\"v9\""));
        assert_eq!(
            reply.last_modified.as_deref(),
            Some("Fri, 09 Oct 2026 00:03:42 GMT")
        );
        assert_eq!(
            reply.cache_control.as_deref(),
            Some("public, max-age=172800")
        );
        assert_eq!(reply.body, b"K9AAA\r\n");
    }

    /// The band map's copy of the call history is parsed once per import: the same file is
    /// handed back without a parse, a new import replaces it, and a Clear forgets it.
    #[test]
    fn the_loaded_history_is_parsed_once_per_import() {
        let d = std::env::temp_dir().join(format!("nexus-rx-history-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        assert!(loaded_history_in(&d).is_none(), "nothing imported");
        call_history::import(&d, "K9AAA,,COOK\n", "a.txt", "ilqp", 100).unwrap();
        let (contest, first) = loaded_history_in(&d).expect("imported");
        assert_eq!(contest, "ilqp");
        let (_, again) = loaded_history_in(&d).unwrap();
        assert!(std::sync::Arc::ptr_eq(&first, &again), "not parsed again");
        call_history::import(&d, "K9BBB,,LAKE\n", "b.txt", "ohqp", 200).unwrap();
        let (contest, next) = loaded_history_in(&d).unwrap();
        assert_eq!(contest, "ohqp");
        assert_eq!(
            next.entries.keys().collect::<Vec<_>>(),
            ["K9BBB"],
            "the new import"
        );
        call_history::clear(&d).unwrap();
        assert!(loaded_history_in(&d).is_none(), "cleared");
        let _ = std::fs::remove_dir_all(&d);
    }
}
