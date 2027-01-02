//! QRZ XML transport (the `live` feature) — a thin authenticated HTTPS GET, used
//! for BOTH steps of the session-key flow (login → key, then lookup).
//!
//! All QRZ knowledge (URL shape, XML parsing, session handling) lives in the pure
//! [`tempo_core::qrz`]; this module just moves bytes. The orchestration (cache the
//! session key, re-login on expiry) lives in the shell.
//!
//! ⚠️ BOTH request URLs are secret-bearing — the login URL carries the password
//! and the lookup URL carries the session key — so this is as strict as the
//! LoTW/eQSL transports: HTTPS enforced, no redirect-following, and **redacted
//! errors** (a `reqwest::Error`'s `Display`/`source` can echo the request URL, so
//! we never stringify it — only fixed, category-based messages).

use super::neterr;
use std::time::Duration;

/// Fetch a QRZ XML URL (login or lookup, both built by [`tempo_core::qrz`]).
/// Returns the raw XML body; the caller validates with `qrz::is_qrz_xml` and
/// parses with `qrz::parse_session`/`parse_callsign`.
///
/// On any failure returns a **redacted** message that never contains the URL, the
/// password, the session key, or the raw transport error. `app_version` names the Nexus build in
/// the User-Agent ([`user_agent`]).
pub fn fetch(url: &str, app_version: &str) -> Result<String, String> {
    let client = client(CALLBOOK_TIMEOUT)?;
    let request = get_request(&client, url, app_version)?;
    read_callbook_body(client.execute(request).map_err(redact)?)
}

/// POST a `name=value` form body — the QRZ Logbook push (`ACTION=INSERT`). Same
/// HTTPS + redacted discipline as [`fetch`]. ⚠️ The `body` carries the per-logbook
/// API key, so it must NEVER be logged; transport errors echo the URL (no secret)
/// only, and are redacted regardless. A refusal's message carries QRZ's reason without the key
/// ([`read_logbook_answer`]).
pub fn post_form(url: &str, app_version: &str, body: String) -> Result<String, String> {
    let client = client(LOGBOOK_TIMEOUT)?;
    post_form_with(&client, url, app_version, body)
}

/// [`post_form`] on a given `client`, so a test can post to a server on this computer.
fn post_form_with(
    client: &reqwest::blocking::Client,
    url: &str,
    app_version: &str,
    body: String,
) -> Result<String, String> {
    let key = form_key(&body);
    let request = post_request(client, url, app_version, body)?;
    read_logbook_answer(client.execute(request).map_err(redact)?, &key)
}

/// The most a QRZ Logbook answer is read to. A FETCH with no option returns the WHOLE book as one
/// ADIF blob, unpaged, with QRZ's own fields on every record and the tag brackets
/// HTML-entity-encoded: about 1–1.5 KB a contact. Nexus asks for a whole book 250 contacts a page
/// now (#525), but a MODSINCE delta after a long gap is still one answer of any size, and 256 MB
/// holds a 100 000-contact book about twice over. The callbook limit is far too small here.
const LOGBOOK_REPLY_BYTES: u64 = 256 * 1024 * 1024;

/// How long a callbook lookup or login may take, start to finish: a few kilobytes of XML.
const CALLBOOK_TIMEOUT: Duration = Duration::from_secs(20);

/// How long ONE Logbook API request may take, start to finish (#525). The bound used to be the
/// callbook's 20 s, and a first sync asked for the whole book in one request, so a 35 000-contact
/// book could never arrive in time. A whole book now comes a page of 250 contacts at a time
/// (about 300 KB), each page its own request with this bound, so the bound no longer grows with
/// the book; it is wide enough for QRZ to search a big book for one page on a slow line.
const LOGBOOK_TIMEOUT: Duration = Duration::from_secs(60);

/// What Nexus calls itself to QRZ: `Nexus/<version>`, the app's own name and version and nothing
/// else. QRZ asks every application for an identifiable User-Agent and may restrict a generic one;
/// its suggested form adds the user's callsign, which Nexus does not send.
fn user_agent(app_version: &str) -> String {
    super::hrdlog::product(app_version)
}

/// The lookup or login request, built and not sent, so its User-Agent is testable offline. Set on
/// the request itself: a client's default headers are only merged in when it executes.
fn get_request(
    client: &reqwest::blocking::Client,
    url: &str,
    app_version: &str,
) -> Result<reqwest::blocking::Request, String> {
    client
        .get(url)
        .header(reqwest::header::USER_AGENT, user_agent(app_version))
        .build()
        .map_err(redact)
}

/// The Logbook form post, built and not sent, as [`get_request`]. The body carries the API key.
fn post_request(
    client: &reqwest::blocking::Client,
    url: &str,
    app_version: &str,
    body: String,
) -> Result<reqwest::blocking::Request, String> {
    client
        .post(url)
        .header(reqwest::header::USER_AGENT, user_agent(app_version))
        .header(
            reqwest::header::CONTENT_TYPE,
            "application/x-www-form-urlencoded",
        )
        .body(body)
        .build()
        .map_err(redact)
}

/// The live QRZ Logbook API for the operator-invoked **"correct at QRZ"** action.
///
/// It exists so that the pure orchestration in [`tempo_core::qrz_correct`] can name the four
/// calls it is allowed to make instead of posting an arbitrary body: a STATUS, a SINGLE-CALLSIGN
/// FETCH, an INSERT carrying `OPTION=REPLACE`, and a SINGLE-RECORD DELETE. Two of those are new
/// to Nexus's QRZ surface, and they are the read-and-undo half of the feature — they exist
/// BEFORE the first replace is ever sent, not after.
///
/// ⚠️ **The DELETE is destructive at a third party and has no undo** ("Deleted records cannot be
/// recovered" — QRZ's own spec). It is reachable only from the miss-recovery path, and that is
/// enforced by type, not by prose: [`delete_missed_replace`](QrzLogbook::delete_missed_replace)
/// takes a [`tempo_core::qrz::QrzMissRecovery`], whose only constructor is a `RESULT=OK` answer
/// to a replace — QRZ saying its matcher missed and it inserted a duplicate. The value also
/// carries the record's operator-readable name, so nothing can delete a record it cannot name;
/// the name is what the caller logs.
///
/// Every body carries the per-logbook API key, so the same rule as [`post_form`] holds: never
/// log a body, and let [`redact`] own the error text.
pub struct LogbookApi {
    /// The Nexus build, for the User-Agent ([`user_agent`]).
    pub app_version: &'static str,
}

impl tempo_core::qrz_correct::QrzLogbook for LogbookApi {
    fn status(&self, api_key: &str) -> Result<String, String> {
        post_form(
            tempo_core::qrz::QRZ_LOGBOOK_URL,
            self.app_version,
            tempo_core::qrz::build_status_body(api_key),
        )
    }

    fn fetch_callsign(&self, api_key: &str, callsign: &str) -> Result<String, String> {
        post_form(
            tempo_core::qrz::QRZ_LOGBOOK_URL,
            self.app_version,
            tempo_core::qrz::build_fetch_call_body(api_key, callsign),
        )
    }

    fn replace(&self, api_key: &str, adif: &str) -> Result<String, String> {
        post_form(
            tempo_core::qrz::QRZ_LOGBOOK_URL,
            self.app_version,
            tempo_core::qrz::build_insert_body(api_key, adif, true),
        )
    }

    fn delete_missed_replace(
        &self,
        api_key: &str,
        recovery: &tempo_core::qrz::QrzMissRecovery,
    ) -> Result<String, String> {
        post_form(
            tempo_core::qrz::QRZ_LOGBOOK_URL,
            self.app_version,
            tempo_core::qrz::build_delete_body(api_key, recovery),
        )
    }
}

/// The HTTPS client every QRZ request goes out on, each request bounded by `timeout` and its
/// connection by the callbook's bound.
fn client(timeout: Duration) -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .timeout(timeout)
        .connect_timeout(CALLBOOK_TIMEOUT)
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "QRZ: HTTP client initialization failed".to_string())
}

/// A callbook lookup or login answer ([`fetch`]): a few kilobytes of XML.
fn read_callbook_body(resp: reqwest::blocking::Response) -> Result<String, String> {
    read_body(resp, super::body::CALLBOOK_REPLY_BYTES)
}

/// The API key in a Logbook form `body`.
fn form_key(body: &str) -> String {
    let key = body.split('&').find_map(|pair| pair.strip_prefix("KEY="));
    tempo_core::qrz::urldecode(key.unwrap_or_default())
}

/// The answer to a Logbook request made with `key`. QRZ answers a key it does not know with HTTP
/// 401 and says why in the body (`RESULT=AUTH&REASON=…`), so a refusal's message ends with the
/// reason its body gives (#825).
fn read_logbook_answer(resp: reqwest::blocking::Response, key: &str) -> Result<String, String> {
    if resp.status().is_success() {
        return read_logbook_body(resp);
    }
    let refused = format!("QRZ: server returned HTTP {}", resp.status().as_u16());
    let body = super::body::read_capped(resp, super::body::CALLBOOK_REPLY_BYTES, "QRZ");
    let reason = tempo_core::qrz::parse_push_response(&body.unwrap_or_default()).reason;
    match reason.and_then(|words| words_without_key(&words, key)) {
        Some(words) => Err(format!("{refused}: {words}")),
        None => Err(refused),
    }
}

/// The start of QRZ's `words`, on one line, with the API key masked. `None` when there are none, or
/// when they still show the key in another case, with other separators or percent-encoded.
fn words_without_key(words: &str, key: &str) -> Option<String> {
    let fold = |text: &str| -> String {
        let kept = text.chars().filter(char::is_ascii_alphanumeric);
        kept.map(|c| c.to_ascii_lowercase()).collect()
    };
    let encoded = |b: u8| match b.is_ascii_alphanumeric() {
        true => (b as char).to_string(),
        false => format!("%{b:02X}"),
    };
    let words = tempo_core::qrz_correct::scrub_key(words, key);
    let shown = fold(&words);
    let forms = [
        fold(key),
        fold(&key.bytes().map(encoded).collect::<String>()),
    ];
    if forms.iter().any(|f| !f.is_empty() && shown.contains(f)) {
        return None;
    }
    let line = words.split_whitespace().collect::<Vec<_>>().join(" ");
    let line: String = line.chars().take(200).collect();
    (!line.is_empty()).then_some(line)
}

/// A Logbook API answer ([`post_form`]), which may be the whole logbook.
fn read_logbook_body(resp: reqwest::blocking::Response) -> Result<String, String> {
    read_body(resp, LOGBOOK_REPLY_BYTES)
}

fn read_body(resp: reqwest::blocking::Response, limit: u64) -> Result<String, String> {
    let status = resp.status();
    if !status.is_success() {
        return Err(format!("QRZ: server returned HTTP {}", status.as_u16()));
    }
    super::body::read_capped(resp, limit, "QRZ")
}

/// Map a transport error to a safe, category-only message. Uses ONLY boolean
/// predicates — never `Display`/`to_string`/`source`, any of which can leak the
/// password- or key-bearing URL.
fn redact(e: reqwest::Error) -> String {
    neterr::redact("QRZ", &e)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// An answer of a normal size is read whole; one past the callbook limit is refused, not
    /// read to the end.
    #[test]
    fn a_callbook_answer_past_the_limit_is_refused() {
        let normal = tempo_core::qrz::fixtures::LOOKUP_FULL;
        let huge = vec![b' '; super::super::body::CALLBOOK_REPLY_BYTES as usize + 1];
        let port = super::super::body::serve(vec![
            super::super::body::ok_reply(normal.as_bytes()),
            super::super::body::ok_reply(&huge),
        ]);
        let get =
            || reqwest::blocking::get(format!("http://127.0.0.1:{port}/")).expect("loopback reply");
        assert_eq!(read_callbook_body(get()).as_deref(), Ok(normal));
        let err = read_callbook_body(get()).unwrap_err();
        assert!(
            err.starts_with("QRZ: ") && err.contains("larger than"),
            "{err}"
        );
    }

    /// A whole-book FETCH answer of several megabytes, as QRZ sends it (entity-encoded ADIF after
    /// `RESULT=OK&COUNT=`), is read whole through the Logbook API's reader, every record in it;
    /// the same answer read as a callbook lookup is still refused.
    #[test]
    fn a_whole_logbook_fetch_of_several_megabytes_is_read_whole() {
        let record = "&lt;CALL:5&gt;W1AW&lt;QSO_DATE:8&gt;20240101&lt;TIME_ON:4&gt;1200\
                      &lt;BAND:3&gt;20m&lt;MODE:3&gt;FT8&lt;APP_QRZLOG_STATUS:1&gt;C&lt;eor&gt;\n";
        let count = 4 * 1024 * 1024 / record.len() + 1;
        let body = format!("RESULT=OK&COUNT={count}&ADIF={}", record.repeat(count));
        assert!(body.len() > 4 * 1024 * 1024);
        let port = super::super::body::serve(vec![
            super::super::body::ok_reply(body.as_bytes()),
            super::super::body::ok_reply(body.as_bytes()),
        ]);
        let get =
            || reqwest::blocking::get(format!("http://127.0.0.1:{port}/")).expect("loopback reply");
        let read = read_logbook_body(get()).expect("a whole book is read");
        assert_eq!(read.len(), body.len());
        let fetched = tempo_core::qrz::parse_fetch(&read);
        assert!(fetched.ok);
        assert_eq!(fetched.count as usize, count);
        assert!(tempo_core::qrz::is_whole_fetch(&fetched));
        let err = read_callbook_body(get()).unwrap_err();
        assert!(err.contains("larger than 256 KB"), "{err}");
    }

    /// What [`post_form`] says of a `status` answer carrying `said`, to a request made with the
    /// key `ABCD-0A0B-1C1D-2E2F`.
    fn refused(status: &str, said: &str) -> String {
        refused_with("ABCD-0A0B-1C1D-2E2F", status, said)
    }

    fn refused_with(key: &str, status: &str, said: &str) -> String {
        let reply = format!(
            "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{said}",
            said.len()
        );
        let port = super::super::body::serve(vec![reply.into_bytes()]);
        let resp = reqwest::blocking::get(format!("http://127.0.0.1:{port}/")).expect("reply");
        let key = form_key(&tempo_core::qrz::build_status_body(key));
        read_logbook_answer(resp, &key).unwrap_err()
    }

    /// The operator reads why QRZ refused (#825). The 401 is QRZ's own answer to a made-up key
    /// (2027-01-01); the 403's words are invented, since no real one has been seen. A page that
    /// is not the API's answer still gives the number alone.
    #[test]
    fn a_refusal_says_why_in_qrz_own_words() {
        assert_eq!(
            refused(
                "401 Unauthorized",
                "STATUS=AUTH&RESULT=AUTH&REASON=invalid api key\n&EXTENDED=\n"
            ),
            "QRZ: server returned HTTP 401: invalid api key"
        );
        assert_eq!(
            refused("403 Forbidden", "RESULT=AUTH&REASON=no+subscription"),
            "QRZ: server returned HTTP 403: no subscription"
        );
        for page in ["<html><p>Blocked & REASON</p></html>", "RESULT=AUTH", ""] {
            assert_eq!(
                refused("403 Forbidden", page),
                "QRZ: server returned HTTP 403"
            );
        }
        let long = refused("403 Forbidden", &format!("REASON={}", "x".repeat(5000)));
        assert!(long.len() < 300, "{}", long.len());
    }

    /// QRZ may echo the request, and the request holds the key: masked where it stands as it was
    /// sent, and no words at all where it shows in another form.
    #[test]
    fn a_refusal_never_shows_the_api_key() {
        assert_eq!(
            refused(
                "403 Forbidden",
                "REASON=bad request KEY ABCD-0A0B-1C1D-2E2F here"
            ),
            "QRZ: server returned HTTP 403: bad request KEY «api key» here"
        );
        for echo in [
            "abcd-0a0b-1c1d-2e2f",
            "ABCD 0A0B 1C1D 2E2F",
            "ABCD0A0B1C1D2E2F",
            "ABCD%252D0A0B%252D1C1D%252D2E2F",
        ] {
            assert_eq!(
                refused("403 Forbidden", &format!("REASON=key {echo} refused")),
                "QRZ: server returned HTTP 403",
                "{echo}"
            );
        }
        // A key pasted with something in it that is sent percent-encoded.
        for echo in ["ABCD 0A0B/1C1D", "ABCD%25200A0B%252F1C1D"] {
            let said = refused_with(
                "ABCD 0A0B/1C1D",
                "403 Forbidden",
                &format!("REASON=key {echo} refused"),
            );
            assert!(!said.contains("0A0B"), "{said}");
        }
    }

    /// What a whole Logbook post with the made-up key `ABCD-0A0B-1C1D-2E2F` says when a local
    /// server reads it to its end and answers `status` with `said`.
    fn posted(status: &str, said: &str) -> String {
        use std::io::{Read, Write};
        let reply = format!(
            "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{said}",
            said.len()
        );
        let server = std::net::TcpListener::bind("127.0.0.1:0").expect("bind");
        let port = server.local_addr().expect("addr").port();
        std::thread::spawn(move || {
            let (mut s, _) = server.accept().expect("accept");
            let (mut got, mut b) = (Vec::new(), [0u8; 1]);
            while !got.ends_with(b"&ACTION=STATUS") && matches!(s.read(&mut b), Ok(1)) {
                got.push(b[0]);
            }
            let _ = s.write_all(reply.as_bytes());
        });
        post_form_with(
            &reqwest::blocking::Client::new(),
            &format!("http://127.0.0.1:{port}/api"),
            "1.19.0",
            tempo_core::qrz::build_status_body("ABCD-0A0B-1C1D-2E2F"),
        )
        .unwrap_err()
    }

    /// The post hands the key it sent to the reader of the answer, so an echo of it is masked.
    #[test]
    fn a_refused_post_masks_the_key_it_was_sent_with() {
        assert_eq!(
            posted("403 Forbidden", "REASON=bad key ABCD-0A0B-1C1D-2E2F here"),
            "QRZ: server returned HTTP 403: bad key «api key» here"
        );
    }

    /// The post itself reads a refusal for its reason, not only its number.
    #[test]
    fn a_refused_post_says_why() {
        assert_eq!(
            posted(
                "401 Unauthorized",
                "STATUS=AUTH&RESULT=AUTH&REASON=invalid api key\n&EXTENDED=\n"
            ),
            "QRZ: server returned HTTP 401: invalid api key"
        );
    }

    /// The key is masked before the words are cut at 200 characters: a key lying across the cut
    /// does not show its first part.
    #[test]
    fn a_key_across_the_cut_shows_no_part_of_itself() {
        for before in [182, 190, 199] {
            let words = "x".repeat(before);
            let said = refused(
                "403 Forbidden",
                &format!("REASON={words}ABCD-0A0B-1C1D-2E2F refused"),
            );
            let masked: String = format!("{words}«api key» refused")
                .chars()
                .take(200)
                .collect();
            assert_eq!(said, format!("QRZ: server returned HTTP 403: {masked}"));
        }
    }

    /// Every QRZ request, the callbook lookup and login and each Logbook post, names Nexus and its
    /// version, and nothing that identifies the operator.
    #[test]
    fn every_qrz_request_names_nexus_and_its_version_only() {
        let client = client(CALLBOOK_TIMEOUT).expect("client");
        let lookup = get_request(
            &client,
            "https://xmldata.qrz.com/xml/current/?s=KEY&callsign=AA7BQ",
            "1.19.0",
        )
        .expect("request");
        let post = post_request(
            &client,
            tempo_core::qrz::QRZ_LOGBOOK_URL,
            "1.19.0",
            "KEY=K&ACTION=STATUS".into(),
        )
        .expect("request");
        for request in [&lookup, &post] {
            let agents: Vec<_> = request
                .headers()
                .get_all(reqwest::header::USER_AGENT)
                .iter()
                .collect();
            assert_eq!(agents, ["Nexus/1.19.0"], "{}", request.method());
        }
        // A version can never end the header early.
        assert_eq!(user_agent("1.19.0\r\nX-Evil: 1"), "Nexus/1.19.0X-Evil1");
    }

    #[test]
    fn non_https_url_is_rejected_without_leaking_secrets() {
        // `.https_only(true)` rejects http before network I/O, and `redact` must
        // scrub the URL/password/key from the message. A lookup URL carries the
        // session key; a login URL the password — neither may appear.
        let secret =
            "http://xmldata.qrz.example/xml/current/?s=SECRETKEY&callsign=AA7BQ&password=Sup3r";
        let err = fetch(secret, "1.19.0").unwrap_err();
        assert!(!err.contains("SECRETKEY"), "session key leaked: {err}");
        assert!(!err.contains("Sup3r"), "password leaked: {err}");
        assert!(
            !err.contains("xmldata.qrz.example"),
            "host/URL leaked: {err}"
        );
        assert!(err.starts_with("QRZ: "), "unexpected message: {err}");
    }

    #[test]
    fn post_form_rejects_http_without_leaking_the_api_key() {
        // The POST body carries the per-logbook API key; a redacted error must not
        // surface it (nor the URL).
        let err = post_form(
            "http://logbook.qrz.example/api",
            "1.19.0",
            "KEY=SECRETKEY-1234&ACTION=INSERT&ADIF=%3Ceor%3E".to_string(),
        )
        .unwrap_err();
        assert!(!err.contains("SECRETKEY-1234"), "API key leaked: {err}");
        assert!(
            !err.contains("logbook.qrz.example"),
            "host/URL leaked: {err}"
        );
        assert!(err.starts_with("QRZ: "), "unexpected message: {err}");
    }

    #[test]
    fn a_delete_body_never_reaches_an_error_message() {
        // The DELETE is the destructive call, so its body gets the same proof the others do.
        // No network: `.https_only(true)` refuses an http URL before any I/O, which is how
        // every test on this transport stays offline.
        let recovery = tempo_core::qrz::QrzMissRecovery::from_missed_replace(
            &tempo_core::qrz::QrzPush {
                result: tempo_core::qrz::QrzPushResult::Ok,
                logid: Some("130877825".into()),
                count: 1,
                reason: None,
            },
            "W1AW on 2024-03-01 at 1432Z",
        )
        .expect("a missed replace authorises the delete");
        let body = tempo_core::qrz::build_delete_body("SECRETKEY-1234", &recovery);
        // POSITIVE CONTROL: the body really does carry the key, so a clean error below is the
        // redaction working rather than a fixture with nothing in it.
        assert!(body.contains("SECRETKEY-1234"), "{body}");
        let err = post_form("http://logbook.qrz.example/api", "1.19.0", body).unwrap_err();
        assert!(!err.contains("SECRETKEY-1234"), "API key leaked: {err}");
        assert!(!err.contains("130877825"), "log id leaked: {err}");
        assert!(err.starts_with("QRZ: "), "unexpected message: {err}");
    }
}
