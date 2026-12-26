//! The Open Spotting Network's band figures: the HTTP, the one thread that makes the requests, and
//! what the screens read.
//!
//! Every decision is [`tempo_app::osn_figures`]'s: whether anything may be asked, what, when, and
//! what a reply means. This module only carries it out, as [`crate::osn`] does for the scores.
//!
//! - **One thread, "nexus-osn-figures"**, started once per run ([`spawn`]). It wakes every
//!   [`EVERY`], reads the settings from the engine with `engine_try_lock`, and makes the one request
//!   that is due, if any ([`wake`]). ⛔ A wake that could not read the engine asks nothing: the last
//!   answer about the operator's consent is never used in place of the present one. The request
//!   starts as every request to the network does ([`tempo_app::osn::ask`], [`crate::osn::may_start`]),
//!   so none starts once Nexus is closing either.
//! - **Nothing waits for a request.** The engine is let go before it starts, and the figures' own
//!   lock is free while it runs, so a screen's read never waits on the network.
//! - **The settings are read again when an answer is in** ([`ReadAgain`]): the gate may have shut
//!   while the request was on its way, and then the answer is dropped.
//! - **Off means silent.** The HTTP client is built on the first request, so until the operator has
//!   accepted the text about these requests no socket is opened and no name is looked up.
//! - **The screens never reach the server.** They read what this computer holds, which is also what
//!   keeps a route asked for ([`tempo_app::osn_figures::WANTED_S`]).
//! - **A computer driving another station asks nothing.** Its launch opens no station and starts no
//!   worker (`client_mode`), and these commands run on the computer the operator sits at, never at
//!   the station, so there they answer "off".
//!
//! No test here reaches the real server: they run against a local stand-in.

use std::path::Path;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use tempo_app::engine::{engine_lock, Engine};
use tempo_app::osn::{server_url, Leave, Reply, REQUEST_TIMEOUT_S};
use tempo_app::osn_figures::{
    lock, pass, Context, Figures, FiguresState, Getter, Notice, Route, View, GIVEN_NAME,
};

use crate::osn::{may_start, now, retry_after_s, user_agent, EVERY, REPLY_CAP};
use crate::SharedEngine;

/// The figures, one per process: the worker and the commands share them.
fn shared() -> &'static Mutex<Figures> {
    static SHARED: OnceLock<Mutex<Figures>> = OnceLock::new();
    SHARED.get_or_init(Default::default)
}

/// The real GET. Its client is built on first use, so a run that never asks never makes one. It
/// follows no redirect (one comes back as the reply, a refusal), keeps no cookie and no copy of an
/// answer, and asks for a compressed one. The report card's requests go through it too
/// ([`crate::osn_card`]).
pub(crate) struct Http {
    /// What a whole request may take, its reply included.
    limit: Duration,
    client: OnceLock<Result<reqwest::blocking::Client, String>>,
}

impl Http {
    pub(crate) fn new() -> Self {
        Self::within(Duration::from_secs(REQUEST_TIMEOUT_S))
    }

    fn within(limit: Duration) -> Self {
        Self {
            limit,
            client: OnceLock::new(),
        }
    }

    /// Whether a request was ever made ready.
    #[cfg(test)]
    pub(crate) fn made(&self) -> bool {
        self.client.get().is_some()
    }

    fn client(&self) -> Result<&reqwest::blocking::Client, String> {
        self.client
            .get_or_init(|| {
                reqwest::blocking::Client::builder()
                    .timeout(self.limit)
                    .user_agent(user_agent())
                    .redirect(reqwest::redirect::Policy::none())
                    .gzip(true)
                    .build()
                    .map_err(|e| e.to_string())
            })
            .as_ref()
            .map_err(Clone::clone)
    }

    /// The GET, with `held` as its `If-None-Match` when there is one. ⛔ A test build asks a stand-in on
    /// this machine and no other server.
    pub(crate) fn get_unless(
        &self,
        _: Leave,
        url: &str,
        held: Option<&str>,
    ) -> Result<Reply, String> {
        #[cfg(test)]
        assert!(url.starts_with("http://127."), "a test asked a server");
        // The limit set on the request, not only on the client: the client's starts afresh at each
        // read of the body, so a server that trickles its reply would hold the request for as long
        // as it liked. The request's own counts from the start to the last byte.
        let mut request = self.client()?.get(url).timeout(self.limit);
        if let Some(held) = held {
            request = request.header(reqwest::header::IF_NONE_MATCH, held);
        }
        let resp = request.send().map_err(|e| e.to_string())?;
        let status = resp.status().as_u16();
        let retry_after = resp
            .headers()
            .get(reqwest::header::RETRY_AFTER)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| retry_after_s(v, now()))
            .filter(|_| matches!(status, 429 | 503));
        // The cap counts the bytes after unpacking, so a small reply that unpacks to a huge one is
        // given up at the cap.
        let body = match propagation::live::body::read_capped(
            resp,
            REPLY_CAP,
            "Open Spotting Network server",
        ) {
            Ok(body) => body,
            Err(e) if status == 200 => return Err(e),
            // What a refusal says stands without its body.
            Err(_) => String::new(),
        };
        Ok(Reply {
            status,
            body,
            retry_after,
        })
    }
}

impl Getter for Http {
    fn get(&self, leave: Leave, url: &str) -> Result<Reply, String> {
        self.get_unless(leave, url, None)
    }
}

/// What the rules need from the engine now.
fn context(eng: &Engine) -> Context {
    Context::from_settings(eng.settings(), eng.in_field_day())
}

/// `getter`, with the settings read right before a request, which a busy engine puts off, and again
/// once the answer is in and before the rules take it: a request can be on its way for [`REQUEST_TIMEOUT_S`], and ⛔ an answer that comes after the gate
/// shut is dropped. This read waits for the engine rather than skip; the thread holds nothing then.
struct ReadAgain<'a> {
    getter: &'a dyn Getter,
    figures: &'a Mutex<Figures>,
    engine: &'a SharedEngine,
}

impl Getter for ReadAgain<'_> {
    fn take_present(&self, figures: &Mutex<Figures>) -> bool {
        may_start(self.engine, context, |ctx| lock(figures).configure(ctx))
    }

    fn get(&self, leave: Leave, url: &str) -> Result<Reply, String> {
        let reply = self.getter.get(leave, url);
        let ctx = context(&engine_lock(self.engine));
        lock(self.figures).configure(ctx);
        reply
    }
}

/// One wake of the worker. Nothing is asked when the engine is busy. The file of notices given is
/// `given`.
fn wake(
    figures: &Mutex<Figures>,
    getter: &dyn Getter,
    server: &str,
    engine: &SharedEngine,
    given: &Path,
    now: impl Fn() -> u64,
) {
    let getter = ReadAgain {
        getter,
        figures,
        engine,
    };
    pass(figures, &getter, server, &now);
    let (save, lines) = {
        let mut f = lock(figures);
        (f.take_given_to_save(now()), f.take_log_lines())
    };
    for line in lines {
        tempo_core::applog::info("osn", &line);
    }
    if let Some(text) = save {
        if let Err(e) = crate::fd_rules_feed::write_atomic(given, text.as_bytes()) {
            tempo_core::applog::warn("osn", &format!("{GIVEN_NAME} could not be written ({e})"));
        }
    }
}

/// The notices given before this run, so a restart repeats none. No file is none given.
fn load_given(figures: &Mutex<Figures>, given: &Path) {
    if let Ok(text) = std::fs::read_to_string(given) {
        lock(figures).load_given(&text);
    }
}

/// Start the worker, once per run.
pub fn spawn(engine: SharedEngine) {
    static STARTED: std::sync::Once = std::sync::Once::new();
    STARTED.call_once(|| {
        let given = crate::settings_path().with_file_name(GIVEN_NAME);
        let started = std::thread::Builder::new()
            .name("nexus-osn-figures".into())
            .spawn(move || {
                load_given(shared(), &given);
                let (http, server) = (Http::new(), server_url());
                loop {
                    std::thread::sleep(EVERY);
                    wake(shared(), &http, &server, &engine, &given, now);
                }
            });
        // Nexus opens without the band figures rather than not at all.
        if let Err(e) = started {
            tempo_core::applog::warn(
                "osn",
                &format!("the Open Spotting Network band figures thread not started ({e})"),
            );
        }
    });
}

// ---- what the screens read ----

/// Whether the band figures are in use on this computer, and the watch list. Reads alone.
#[tauri::command(async)]
pub fn osn_figures_state() -> FiguresState {
    lock(shared()).state()
}

/// "Next hour by area". Reading it keeps it asked for; the request is the worker's.
#[tauri::command(async)]
pub fn osn_bands() -> View {
    lock(shared()).read(Route::Bands, None, now())
}

/// "Entities heard here", as [`osn_bands`].
#[tauri::command(async)]
pub fn osn_dxcc() -> View {
    lock(shared()).read(Route::Dxcc, None, now())
}

/// "Who may hear me" on `band`, as [`osn_bands`]. A band the server has no figures for asks nothing.
#[tauri::command(async)]
pub fn osn_reach(band: String) -> View {
    lock(shared()).read(Route::Reach, Some(&band), now())
}

/// The notices of this run numbered after `after` (0 for all), oldest first. Reads alone.
#[tauri::command(async)]
pub fn osn_notices(after: u64) -> Vec<Notice> {
    lock(shared()).notices(after)
}

#[cfg(test)]
pub(crate) mod tests;
