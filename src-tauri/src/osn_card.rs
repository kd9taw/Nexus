//! The Open Spotting Network's station report card: the HTTP, and the two commands the screen has.
//!
//! Every decision is [`tempo_app::osn_card`]'s: whether a press may ask, what it says, and what a
//! reply means. This module only carries it out.
//!
//! - ⛔ **A request starts in [`osn_card_ask`] and nowhere else**: the operator's press. This module
//!   has no thread, no timer and nothing at launch, and its HTTP client is made on the first press,
//!   so a run in which nobody presses opens no socket and looks up no name.
//! - ⛔ **The settings are read as the press is made** ([`crate::osn::may_start`]): a contest that has
//!   just begun refuses it, and nothing starts once Nexus is closing. An engine that is busy is
//!   waited for, [`ENGINE_WAIT`] at most.
//! - ⛔ **The callsign asked about is written nowhere.** No line of the log is made here, and the
//!   HTTP library's error, which names the address, is dropped where it arises.
//! - **Nothing waits for a request**: it runs on the blocking pool, with the engine let go and the
//!   card's own lock free, so the screen's other reads go on.
//! - **A computer driving another station asks nothing.** It has no engine of its own, and there
//!   both commands answer so.
//!
//! No test here reaches the real server: they run against a local stand-in, and in a test build the
//! HTTP refuses any other address ([`crate::osn_figures::Http`]).

use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use tempo_app::osn::{server_url, Leave, Reply};
use tempo_app::osn_card::{lock, press, Card, Context, Getter, State};

use crate::osn::{may_start, now};
use crate::osn_figures::Http;
use crate::SharedEngine;

/// How long a press waits for a busy engine before it is given up.
const ENGINE_WAIT: Duration = Duration::from_secs(3);

/// The card, one per process, in memory only: it goes when Nexus closes.
fn shared() -> &'static Mutex<Card> {
    static SHARED: OnceLock<Mutex<Card>> = OnceLock::new();
    SHARED.get_or_init(Default::default)
}

fn client() -> &'static Http {
    static CLIENT: OnceLock<Http> = OnceLock::new();
    CLIENT.get_or_init(Http::new)
}

fn clock() -> (u64, Instant) {
    (now(), Instant::now())
}

/// The HTTP, with the engine whose settings every press asks first.
struct Station<'a> {
    http: &'a Http,
    engine: &'a SharedEngine,
}

impl Getter for Station<'_> {
    fn take_present(&self, card: &Mutex<Card>) -> bool {
        let given_up = Instant::now() + ENGINE_WAIT;
        loop {
            let read = may_start(
                self.engine,
                |eng| Context::from_settings(eng.settings(), eng.in_field_day()),
                |context| lock(card).configure(context),
            );
            if read || Instant::now() >= given_up {
                return read;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    fn get(&self, leave: Leave, url: &str) -> Option<Reply> {
        tempo_app::osn_figures::Getter::get(self.http, leave, url).ok()
    }
}

/// What the screen shows. Reads alone: ⛔ this never asks the network.
#[tauri::command]
pub fn osn_card_state<R: tauri::Runtime>(app: tauri::AppHandle<R>) -> State {
    if tauri::Manager::try_state::<SharedEngine>(&app).is_none() {
        return State::driving();
    }
    let (now, steady) = clock();
    lock(shared()).state(now, steady)
}

/// ⛔ The operator pressed "Show my card", "Show card", or "Open" on a band: the one place a request
/// for a card starts. `call` is the callsign in the box, or for `band` that of the card on screen.
#[tauri::command]
pub async fn osn_card_ask<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    call: String,
    band: Option<String>,
) -> Result<State, String> {
    let Some(engine) = tauri::Manager::try_state::<SharedEngine>(&app) else {
        return Ok(State::driving());
    };
    let engine = SharedEngine::clone(&engine);
    tauri::async_runtime::spawn_blocking(move || {
        let station = Station {
            http: client(),
            engine: &engine,
        };
        let server = server_url();
        press(shared(), &station, &server, &call, band.as_deref(), clock)
    })
    .await
    .map_err(|_| "the report card's request did not finish".to_string())
}

#[cfg(test)]
mod tests;
