//! The Open Spotting Network's band figures: the HTTP, the one thread that makes the requests, and
//! what the screens read.
//!
//! Every decision is [`tempo_app::osn_figures`]'s: whether anything may be asked, what, when, and
//! what a reply means. This module only carries it out, as [`crate::osn`] does for the scores.
//!
//! - **One thread, "nexus-osn-figures"**, started once per run ([`spawn`]). It wakes every
//!   [`EVERY`], reads the settings from the engine with `engine_try_lock`, and makes the one request
//!   that is due, if any ([`wake`]). ⛔ A wake that could not read the engine asks nothing: the last
//!   answer about the operator's consent is never used in place of the present one.
//! - **Nothing waits for a request.** The engine is let go before it starts, and the figures' own
//!   lock is free while it runs, so a screen's read never waits on the network.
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

use tempo_app::engine::{engine_try_lock, Engine};
use tempo_app::osn::{server_url, Reply, REQUEST_TIMEOUT_S};
use tempo_app::osn_figures::{
    lock, pass, Context, Figures, FiguresState, Getter, Notice, Route, View, GIVEN_NAME,
};

use crate::osn::{now, retry_after_s, user_agent, EVERY, REPLY_CAP};
use crate::SharedEngine;

/// The figures, one per process: the worker and the commands share them.
fn shared() -> &'static Mutex<Figures> {
    static SHARED: OnceLock<Mutex<Figures>> = OnceLock::new();
    SHARED.get_or_init(Default::default)
}

/// The real GET. Its client is built on first use, so a run that never asks never makes one. It
/// follows no redirect (one comes back as the reply, a refusal), keeps no cookie and no copy of an
/// answer, and asks for a compressed one.
struct Http {
    client: OnceLock<Result<reqwest::blocking::Client, String>>,
}

impl Http {
    fn new() -> Self {
        Self {
            client: OnceLock::new(),
        }
    }

    fn client(&self) -> Result<&reqwest::blocking::Client, String> {
        self.client
            .get_or_init(|| {
                reqwest::blocking::Client::builder()
                    .timeout(Duration::from_secs(REQUEST_TIMEOUT_S))
                    .user_agent(user_agent())
                    .redirect(reqwest::redirect::Policy::none())
                    .gzip(true)
                    .build()
                    .map_err(|e| e.to_string())
            })
            .as_ref()
            .map_err(Clone::clone)
    }
}

impl Getter for Http {
    fn get(&self, url: &str) -> Result<Reply, String> {
        let _ = (self.client()?, url);
        Err("not built yet".into())
    }
}

/// What the rules need from the engine now.
fn context(eng: &Engine) -> Context {
    Context::from_settings(eng.settings(), eng.in_field_day())
}

/// One wake of the worker. `read` is `None` when the engine was busy: nothing is asked then. The
/// file of notices given is `given`.
fn wake(
    figures: &Mutex<Figures>,
    getter: &dyn Getter,
    server: &str,
    read: Option<Context>,
    given: &Path,
    now: impl Fn() -> u64,
) {
    let _ = (figures, getter, server, read, given, now);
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
                    let read = match engine_try_lock(&engine) {
                        Ok(eng) => Some(context(&eng)),
                        Err(std::sync::TryLockError::Poisoned(p)) => Some(context(&p.into_inner())),
                        Err(std::sync::TryLockError::WouldBlock) => None,
                    };
                    wake(shared(), &http, &server, read, &given, now);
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
mod tests;
