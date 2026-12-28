//! RepeaterBook export transport (the `live` feature) — one authenticated GET
//! per US state. Parsing lives in the pure [`crate::repeaters`]; caching, TTL
//! and per-state throttling live in the shell.
//!
//! Compliance (RepeaterBook API terms, 2026): access is approval-gated, and
//! there are two mutually exclusive paths, chosen per user.
//!
//! 1. PERSONAL. The user generates their own `rbuapp_…` token from their
//!    RepeaterBook account ("API Apps" dashboard) and pastes it into Settings.
//!    [`fetch_state`] then calls RepeaterBook directly under that user's own
//!    account. The token rides the `X-RB-App-Token` header (never a URL, never
//!    logged).
//! 2. SHARED. A user with no personal token holds no credential at all;
//!    [`fetch_state_proxy`] calls our Worker, which is the only thing that ever
//!    holds a shared token. Pending RepeaterBook's approval, so it currently
//!    503s and the shell falls through to hearham.
//!
//! No RepeaterBook credential is embedded in this client, the installer, or
//! the repo, in any form including build-time injection — baking one is
//! forbidden by RB's terms (unlike ClubLog, whose app keys are meant to be
//! embedded; that pattern does NOT transfer). The User-Agent uniquely
//! identifies the app with a contact address; rate limits are unpublished, so a
//! 429 maps to a DISTINCT error ([`Failure::RateLimited`]) the shell treats as
//! "serve the stale cache and ask RepeaterBook for nothing more for a while". Data is fetched per-user, on demand, for programming that user's
//! own radios — never redistributed or bundled.

use super::neterr;
use std::time::Duration;

/// Uniquely-identifying UA per RepeaterBook's API requirements, in their
/// `AppName/1.0 (VendorOrSite; Contact)` format. This MUST match the value on
/// file with the approved application byte-for-byte (a mismatch is denied), so
/// the version here is the API-CLIENT version — deliberately NOT the app
/// version, and bumped only if the integration itself changes (update the
/// approved value with RepeaterBook first).
const UA: &str = "Nexus/1.0 (hamradiotools.io; kd9taw@protonmail.com)";

/// Why a state's export did not come, as far as the next request depends on it. Its `Display` is
/// for the connection log: fixed words, never the token.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Failure {
    /// 429: ask for nothing more, for at least the seconds its `Retry-After` names (0 when it
    /// names none, or a date).
    RateLimited(i64),
    /// The token, or through the proxy this build, was refused: every other state would be too.
    Refused(&'static str),
    /// This one request failed: no answer in time, no network, a server error.
    Other(String),
}

impl std::fmt::Display for Failure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Failure::RateLimited(_) => f.write_str("RepeaterBook: rate limited"),
            Failure::Refused(why) => f.write_str(why),
            Failure::Other(why) => f.write_str(why),
        }
    }
}

impl From<String> for Failure {
    fn from(why: String) -> Self {
        Failure::Other(why)
    }
}

/// The [`Failure`] of a 429 reply.
fn rate_limited(resp: &reqwest::blocking::Response) -> Failure {
    let after = resp.headers().get(reqwest::header::RETRY_AFTER);
    let secs = after.and_then(|v| v.to_str().ok()?.trim().parse::<u32>().ok());
    Failure::RateLimited(secs.unwrap_or(0).into())
}

/// The Nexus RepeaterBook proxy (centralized model): a Cloudflare Worker on
/// hamradiotools.io holding the approved `app_` token as a SERVER-side secret
/// (never in this client, per RepeaterBook's terms) with a 7-day edge cache
/// per state. Returns 503 until activated — the shell then falls back to
/// hearham, so the feature works before/without RepeaterBook approval.
const PROXY_URL: &str = "https://rb.hamradiotools.io/rb/export";

/// Proxy client key, baked at build time from `NEXUS_RB_CLIENT_KEY`.
///
/// ⚠️ DETERRENCE, NOT AUTHENTICATION, and it must never be described as
/// authentication. Nexus is a distributed desktop application: anything shipped
/// in the binary can be extracted from it, so this cannot establish that a
/// caller IS Nexus. It filters casual scrapers off the proxy and identifies our
/// traffic, nothing more. Real per-caller authentication needs a per-user
/// credential, which is exactly what the personal `rbuapp_` path already is.
///
/// Absent in a build (the env var wasn't set) ⇒ the proxy path returns a LOUD
/// error and the shell falls through to hearham, rather than silently shipping
/// a build whose shared path 403s against a configured Worker.
const CLIENT_KEY: Option<&str> = option_env!("NEXUS_RB_CLIENT_KEY");

/// The most one state's export is read to. The largest state is a few MB of JSON.
const STATE_REPLY_BYTES: u64 = 64 * 1024 * 1024;

/// Fetch one state's export through the Nexus proxy (no RepeaterBook token on
/// this side). Same body/parse contract as [`fetch_state`].
pub fn fetch_state_proxy(state_id: &str) -> Result<String, Failure> {
    let key = CLIENT_KEY
        .map(str::trim)
        .filter(|k| !k.is_empty())
        .ok_or_else(|| "RepeaterBook: this build has no proxy client key".to_string())?;
    let c = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(30))
        .user_agent(UA)
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "RepeaterBook: HTTP client initialization failed".to_string())?;
    let url = format!("{PROXY_URL}?state_id={}", state_id.trim());
    let resp = c
        .get(url)
        .header("x-nexus-client", key)
        .send()
        .map_err(redact)?;
    let status = resp.status();
    if status.as_u16() == 429 {
        return Err(rate_limited(&resp));
    }
    if status.as_u16() == 503 {
        return Err("RepeaterBook: proxy not activated".to_string().into());
    }
    if status.as_u16() == 403 {
        // The Worker has a client key configured and ours didn't match — a
        // build/deploy mismatch, not a user-facing condition. Distinct so it
        // isn't mistaken for a RepeaterBook outage.
        return Err(Failure::Refused(
            "RepeaterBook: proxy rejected this build's client key",
        ));
    }
    if !status.is_success() {
        return Err(format!("RepeaterBook: proxy returned HTTP {}", status.as_u16()).into());
    }
    Ok(super::body::read_capped(
        resp,
        STATE_REPLY_BYTES,
        "RepeaterBook",
    )?)
}

/// Fetch one state's repeater export (JSON body, parsed by
/// [`crate::repeaters::parse_repeaterbook_json`]). `state_id` is a US FIPS code
/// from [`crate::repeaters::state_id_for`].
pub fn fetch_state(token: &str, state_id: &str) -> Result<String, Failure> {
    let c = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(30))
        .user_agent(UA)
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "RepeaterBook: HTTP client initialization failed".to_string())?;
    let url = format!(
        "https://www.repeaterbook.com/api/export.php?state_id={}",
        state_id.trim()
    );
    let resp = c
        .get(url)
        .header("X-RB-App-Token", token.trim())
        .send()
        .map_err(redact)?;
    read_reply(resp)
}

/// What RepeaterBook's own reply to a state's request says.
fn read_reply(resp: reqwest::blocking::Response) -> Result<String, Failure> {
    let status = resp.status();
    if status.as_u16() == 429 {
        return Err(rate_limited(&resp));
    }
    if status.as_u16() == 401 || status.as_u16() == 403 {
        return Err(Failure::Refused(
            "RepeaterBook: token rejected — check the token in Settings ▸ Uploads and lookups ▸ Confirmations",
        ));
    }
    if !status.is_success() {
        return Err(format!("RepeaterBook: server returned HTTP {}", status.as_u16()).into());
    }
    Ok(super::body::read_capped(
        resp,
        STATE_REPLY_BYTES,
        "RepeaterBook",
    )?)
}

/// Category-only error mapping — the request carries the token in a header, so
/// we never stringify the transport error (qrz.rs discipline).
fn redact(e: reqwest::Error) -> String {
    neterr::redact("RepeaterBook", &e)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::live::body::{ok_reply, serve};

    /// What `reply`, sent by a server on this PC to a request carrying a token, reads as.
    fn answer(reply: Vec<u8>) -> Result<String, Failure> {
        let resp = reqwest::blocking::Client::new()
            .get(format!("http://127.0.0.1:{}/export", serve(vec![reply])))
            .header("X-RB-App-Token", "rbuapp_secret")
            .send()
            .expect("a loopback reply");
        read_reply(resp)
    }
    fn refusal(status: &str, headers: &str) -> Vec<u8> {
        format!("HTTP/1.1 {status}\r\n{headers}Content-Length: 13\r\nConnection: close\r\n\r\nrbuapp_secret")
            .into_bytes()
    }

    /// The shell stops asking on a refusal and goes by the wait RepeaterBook names, so each reply
    /// has to arrive as the kind it is.
    #[test]
    fn each_refusal_arrives_as_its_own_kind_with_the_wait_it_names() {
        let limited = |headers| answer(refusal("429 Too Many Requests", headers));
        assert_eq!(
            limited("Retry-After: 3600\r\n"),
            Err(Failure::RateLimited(3600))
        );
        assert_eq!(limited(""), Err(Failure::RateLimited(0)));
        assert_eq!(
            limited("Retry-After: Mon, 28 Dec 2026 12:00:00 GMT\r\n"),
            Err(Failure::RateLimited(0))
        );
        for status in ["401 Unauthorized", "403 Forbidden"] {
            assert!(
                matches!(answer(refusal(status, "")), Err(Failure::Refused(_))),
                "{status}"
            );
        }
        let down = answer(refusal("502 Bad Gateway", ""));
        assert!(matches!(down, Err(Failure::Other(_))), "{down:?}");
        // CONTROL: a good answer is its body.
        assert_eq!(answer(ok_reply(b"{}")), Ok("{}".to_string()));
    }

    /// The words go to the connection log, so neither the token sent nor what the server echoes
    /// of it may be in them.
    #[test]
    fn no_failure_repeats_the_token() {
        for status in [
            "429 Too Many Requests",
            "401 Unauthorized",
            "403 Forbidden",
            "500 Internal Server Error",
        ] {
            let e = answer(refusal(status, "")).expect_err(status);
            assert!(!format!("{e} {e:?}").contains("rbuapp_"), "{e}");
        }
    }
}
