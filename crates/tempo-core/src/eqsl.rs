//! Pure eQSL.cc InBox-download helpers — the offline, unit-testable core of the
//! eQSL confirmation sync (mirrors [`crate::lotw`]). No I/O.
//!
//! eQSL's `DownloadInBox.cfm` is a **two-step** flow: step 1 GET returns an HTML
//! page (marker "Your ADIF log file has been built") containing a link to an
//! ephemeral `.adi` file; step 2 GETs that file. This module builds the step-1
//! URL, validates the built-page, extracts + https-normalizes the `.adi` link,
//! validates the final ADIF and checks it is complete, and formats the
//! incremental cursor. The thin two-GET transport lives behind the `live`
//! feature elsewhere; the downloaded ADIF carries `EQSL_QSL_RCVD` (not
//! `QSL_RCVD`), so the existing source-aware [`crate::reconcile`] lands it
//! confirmed-but-NOT-award by construction — eQSL never credits ARRL DXCC/WAS.

/// The eQSL InBox download endpoint. Host + scheme are a hard-coded https
/// constant (never caller-supplied) so the password-bearing query string can only
/// ever go to eQSL over TLS.
pub const EQSL_INBOX_URL: &str = "https://www.eqsl.cc/qslcard/DownloadInBox.cfm";

/// `RcvdSince` for the whole InBox: from 1900-01-01 00:00, where the range eQSL's `DownloadInBox`
/// spec gives the parameter starts ("Everything that was entered into the database on or after this
/// date/time"). The spec gives no meaning to a request that leaves it out, so [`build_inbox_url`]
/// sends this for an empty cursor (the first sync, a changed username, a cleared log), and Logbook ▸
/// Check confirmations sends it outright.
pub const WHOLE_INBOX_SINCE: &str = "190001010000";

/// Step-1 success marker (matched case-insensitively).
const BUILT_MARKER: &str = "your adif log file has been built";

/// Inputs for an InBox download. The fixed nature of the request lives in
/// [`build_inbox_url`]; only the operator-specific bits vary. `Debug` is manual to
/// **redact the password** — it must never reach a log, error string, or the UI.
#[derive(Clone)]
pub struct EqslQuery {
    /// eQSL account username (callsign or the account login).
    pub username: String,
    /// eQSL account password.
    pub password: String,
    /// Incremental cursor `RcvdSince=YYYYMMDDHHMM`. `None`/empty → the whole InBox, asked for from
    /// 1900 ([`WHOLE_INBOX_SINCE`]).
    pub rcvd_since: Option<String>,
    /// The account's QTH Nickname. eQSL's own spec: "if not logged in, if multiple
    /// accounts with same callsign" the `QTHNickname` parameter disambiguates —
    /// without it, such an account's fresh (cookieless, which our transport always
    /// is) authentication simply fails. Field report, 2026-09-01. Not a secret;
    /// `None`/empty omits the parameter and single-profile accounts behave as before.
    pub qth_nickname: Option<String>,
}

impl std::fmt::Debug for EqslQuery {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("EqslQuery")
            .field("username", &self.username)
            .field("password", &"<redacted>")
            .field("rcvd_since", &self.rcvd_since)
            .field("qth_nickname", &self.qth_nickname)
            .finish()
    }
}

/// Percent-encode a query value per RFC 3986 (keep only the unreserved set). Same
/// encoder as [`crate::lotw`]; kept local to avoid cross-module coupling. Byte-wise
/// (UTF-8 safe); critically encodes `&`, `=`, `?`, space in passwords/usernames.
fn pct(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// Build the step-1 InBox URL. Always sends credentials (the cookie trap means a
/// stale session cookie would otherwise override them — the transport uses a fresh
/// cookieless client). The URL contains the password (encoded) — treat as secret.
pub fn build_inbox_url(q: &EqslQuery) -> String {
    let mut url = format!(
        "{EQSL_INBOX_URL}?UserName={}&Password={}",
        pct(&q.username),
        pct(&q.password),
    );
    if let Some(nick) = q.qth_nickname.as_deref() {
        let nick = nick.trim();
        if !nick.is_empty() {
            url.push_str("&QTHNickname=");
            url.push_str(&pct(nick));
        }
    }
    let since = q
        .rcvd_since
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(WHOLE_INBOX_SINCE);
    url.push_str("&RcvdSince=");
    url.push_str(&pct(since));
    url
}

/// True iff the step-1 HTML reports the ADIF file was built (vs a bad-creds/error
/// page). Gate on this before looking for the download link.
pub fn is_built_page(html: &str) -> bool {
    html.to_ascii_lowercase().contains(BUILT_MARKER)
}

/// eQSL's InBox file with no cards in it: its opening line and header, and no records after them.
/// eQSL answers a good login with nothing in the range asked for with a page saying so instead of
/// a file ([`not_built_answer`]), and that answer is this file: it reads as eQSL's, complete,
/// holding nothing.
pub const EMPTY_INBOX: &str =
    "ADIF 3 Export from eQSL.cc\n<PROGRAMID:21>eQSL.cc DownloadInBox\n<EOH>\n";

/// What step 1's page `html` comes to when it is not the built page, read off the page. eQSL
/// answers all of these with HTTP 200: a login it refuses with "Error: No such Username/Password
/// found", and a username it does not know with "Error: No such Callsign found", both the
/// operator's message; a good login with nothing in the range asked for with "You have no log
/// entries", which is the InBox, empty ([`EMPTY_INBOX`]). Any other page says nothing about the
/// login either way, so its message does not either.
pub fn not_built_answer(html: &str) -> Result<&'static str, &'static str> {
    let s = html.to_ascii_lowercase();
    if s.contains("error: no such username/password found")
        || s.contains("error: no such callsign found")
    {
        Err(
            "eQSL did not accept your username or password. Check the eQSL username and password \
             in Settings (your eQSL website login).",
        )
    } else if s.contains("you have no log entries") {
        Ok(EMPTY_INBOX)
    } else {
        Err(
            "eQSL answered with a page that isn't the download. eQSL may be showing an error \
             page, or may be down for maintenance. Try again shortly, and if it keeps happening \
             please report it.",
        )
    }
}

/// Extract the `.adi` download href from the built-page HTML. eQSL serves two
/// links (`.adi` + identical `.txt`); we pick the `.adi`. Returns the raw href
/// (original case) for [`resolve_download_url`]. Robust to single/double quotes;
/// the built page is simple enough not to need a full HTML parser.
pub fn extract_adi_href(html: &str) -> Option<String> {
    for quote in ['"', '\''] {
        for (i, seg) in html.split(quote).enumerate() {
            // Quoted attribute values are the odd-indexed segments.
            if i % 2 == 1 {
                let v = seg.trim();
                if v.to_ascii_lowercase().ends_with(".adi") {
                    return Some(v.to_string());
                }
            }
        }
    }
    None
}

/// Resolve a download `href` against the step-1 `request_url`, **force https**, and
/// **pin the host to eqsl.cc**. Handles eQSL's historical forms: absolute
/// `http://`/`https://`, protocol-relative `//host/...`, root-relative `/...`, and
/// relative `../downloadedfiles/...` (the 2019 move put DownloadedFiles above
/// QSLCard). Forcing https avoids the transport's `https_only` rejecting a
/// legitimate absolute-`http` href; pinning the host keeps step 2 inside the same
/// "only ever talk to eqsl.cc" guarantee step 1 maintains (defense-in-depth — a
/// hostile/MITM'd built-page can't redirect the fetch to an attacker host serving
/// forged confirmations). Returns `None` for a cross-host href.
pub fn resolve_download_url(request_url: &str, href: &str) -> Option<String> {
    const HOST: &str = "https://www.eqsl.cc";
    let h = href.trim();
    let joined = if h.starts_with("https://") {
        h.to_string()
    } else if let Some(r) = h.strip_prefix("http://") {
        format!("https://{r}")
    } else if let Some(r) = h.strip_prefix("//") {
        format!("https://{r}")
    } else if h.starts_with('/') {
        format!("{HOST}{h}")
    } else {
        let base = request_url.split('?').next().unwrap_or(request_url);
        let dir = base.rsplit_once('/').map(|(d, _)| d).unwrap_or(HOST);
        resolve_relative(dir, h)
    };
    let resolved = force_https(&joined);
    if is_eqsl_host(&resolved) {
        Some(resolved)
    } else {
        None
    }
}

/// True iff `url`'s host is `eqsl.cc` or a `*.eqsl.cc` subdomain.
fn is_eqsl_host(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("https://") else {
        return false;
    };
    let authority = rest.split('/').next().unwrap_or(rest);
    let host = authority
        .rsplit('@')
        .next()
        .unwrap_or(authority) // strip any userinfo
        .split(':')
        .next()
        .unwrap_or(authority) // strip any port
        .to_ascii_lowercase();
    host == "eqsl.cc" || host.ends_with(".eqsl.cc")
}

/// Resolve a relative path against a base directory, honoring leading `../`/`./`
/// without ever popping past the `scheme://host`.
fn resolve_relative(base_dir: &str, rel: &str) -> String {
    let mut dir = base_dir.trim_end_matches('/').to_string();
    let mut rest = rel;
    loop {
        if let Some(r) = rest.strip_prefix("../") {
            if let Some(idx) = dir.rfind('/') {
                if idx >= "https://".len() {
                    dir.truncate(idx);
                }
            }
            rest = r;
        } else if let Some(r) = rest.strip_prefix("./") {
            rest = r;
        } else {
            break;
        }
    }
    format!("{dir}/{rest}")
}

fn force_https(url: &str) -> String {
    match url.strip_prefix("http://") {
        Some(rest) => format!("https://{rest}"),
        None => url.to_string(),
    }
}

/// True iff `body` is a genuine eQSL ADIF, so an HTML/error page is never parsed as
/// ADIF. eQSL's human-readable preamble is not stable: older InBox exports began
/// `ADIF 3 Export from eQSL.cc`, while current exports may begin `Received eQSLs
/// for ...`. Validate the eQSL-specific PROGRAMID + an `<eoh>` tag ending the header instead,
/// while retaining the leading-HTML rejection as defense in depth. Only the header
/// region is inspected.
pub fn is_eqsl_adif(body: &str) -> bool {
    let head: String = body
        .chars()
        .take(8192)
        .collect::<String>()
        .to_ascii_lowercase();
    let trimmed = head.trim_start();
    !trimmed.starts_with('<')
        && head.contains("<programid:")
        && head.contains(">eqsl.cc downloadinbox")
        && crate::logbook::import::header_end(head.as_bytes()).is_some()
}

/// True iff the body is a structurally **complete** download: after the header
/// there are either no records (empty InBox — valid and complete) or the last
/// record is terminated with `<eor>`. A truncated-but-HTTP-200 body (partial final
/// record) is detected as incomplete so the caller does NOT advance the sync
/// cursor over records it never received.
pub fn is_complete_eqsl_body(body: &str) -> bool {
    let lower = body.to_ascii_lowercase();
    // The header ends at its `<eoh>` TAG, never at a value that says `<eoh>`.
    match crate::logbook::import::header_end(lower.as_bytes()).map(|i| lower.split_at(i)) {
        Some((_, after)) => {
            let after = after.trim();
            after.is_empty() || after.ends_with("<eor>")
        }
        None => false,
    }
}

/// Format a Unix time as `RcvdSince`'s `YYYYMMDDHHMM`, **flooring to the minute**
/// (seconds dropped, never rounded up). Flooring is load-bearing: the persisted
/// cursor must be `<=` the captured sync time so an inclusive, minute-granular
/// `RcvdSince` re-includes every card at/after it (no server cursor can recover a
/// skipped one). The caller subtracts the timezone safety margin before calling.
pub fn format_rcvd_since(unix_secs: i64) -> String {
    let (y, mo, d, h, mi, _s) = crate::logbook::datetime_utc(unix_secs.max(0) as u64);
    format!("{y:04}{mo:02}{d:02}{h:02}{mi:02}")
}

// ----- WHAT A CARD SAYS OF ITSELF ------------------------------------------
//
// An InBox row carries more than the confirmation. The merge keeps it on the contact the card
// confirms (`crate::reconcile`), in its extra fields (`QsoRecord::extra`) under the ADIF names, so
// an older build keeps and re-emits each and another logger reads it from an export.

/// The day eQSL took the card in, as eQSL wrote it (`YYYYMMDD`).
pub const RCVD_DATE: &str = "EQSL_QSLRDATE";
/// The sender's message to the operator. eQSL sends it as `QSLMSG`, or `QSLMSG_INTL` when it has
/// international characters; ADIF gives those names to the message on the card the operator
/// SENDS, so it is renamed. Not to ADIF's `QSLMSG_RCVD` either: other loggers keep a paper card's
/// message there, and what eQSL brought must go with eQSL's confirmation ([`CARD_FACTS`]) without
/// taking a card's message with it. A field of its own, eQSL's alone.
pub const MESSAGE: &str = "APP_NEXUS_EQSL_QSLMSG";
/// What goes with the card when the contact stops holding it, after a callsign correction or when
/// Check confirmations takes eQSL's confirmation off: its received day, its Authenticity-Guaranteed
/// mark and its message.
pub const CARD_FACTS: [&str; 3] = [RCVD_DATE, crate::logbook::EQSL_AG_FIELD, MESSAGE];

// ----- THE SENT MARK A CARD LEFT -------------------------------------------
//
// Every InBox row carries its sender's own "QSL sent": `QSL_SENT` ("always Y") and `QSL_SENT_VIA`
// ("always E"), with no `QSLSDATE`. Until an InBox row stopped bringing it
// (`crate::logbook::report_rows`), the merge took it whole onto a contact holding no sent mark
// (`QslSent::merge`), so a sync, Check confirmations and an imported InBox left "QSL sent,
// electronic" on the contacts their cards confirmed. Nothing stored tells such a mark from one the
// operator set: the Logbook lists the contacts holding its shape, for the operator to clear.

/// The sent mark a card left: `QSL_SENT` Y and `QSL_SENT_VIA` E as the merge took them, with no
/// date and no clear.
pub const CARD_SENT_MARK: crate::logbook::QslSent = crate::logbook::QslSent {
    sent: true,
    via: Some(crate::logbook::QslVia::Electronic),
    date_unix: None,
    cleared_unix: None,
};

/// Whether `rec` holds the sent mark a card left ([`CARD_SENT_MARK`]) beside eQSL's confirmation,
/// which the same merge gave it. A mark the operator set in Nexus never matches: Nexus dates every
/// mark it sets. One read from another program's file does when that program wrote `QSL_SENT` Y and
/// `QSL_SENT_VIA` E with no `QSLSDATE` on a contact eQSL also confirms.
pub fn holds_card_sent_mark(rec: &crate::logbook::QsoRecord) -> bool {
    rec.qsl_rcvd.eqsl && rec.qsl_sent == CARD_SENT_MARK
}

// ----- eQSL ADIF UPLOAD (ImportADIF.cfm) -----------------------------------

/// The eQSL ADIF-upload endpoint (POST). Hard-coded https constant so the
/// credential-bearing body can only ever go to eQSL over TLS.
pub const EQSL_IMPORT_URL: &str = "https://www.eqsl.cc/qslcard/ImportADIF.cfm";

/// Build the `application/x-www-form-urlencoded` POST body to upload ONE QSO via
/// `ADIFData`. Per the eQSL spec the credentials travel as ADIF header tags
/// (`EQSL_USER`/`EQSL_PSWD`) inside the payload; the whole thing is percent-encoded
/// into the `ADIFData` field. `record_adif` is a single `<…>…<eor>` record (e.g.
/// from [`crate::logbook::adif_record`]). The body carries the password — never log
/// it. ADIF length prefixes are BYTE lengths (ASCII calls/passwords).
///
/// The header also names the program, `PROGRAMID` Nexus at `program_version` (the build's own,
/// passed in because this crate's version is not the app's): eQSL's developer page asks client
/// programs for "LOG_PGM or PROGRAMID in the header", and ImportADIF answers an upload without one
/// "Caution: ProgramID or Logger not found".
pub fn build_upload_body(
    user: &str,
    pswd: &str,
    record_adif: &str,
    qth_nickname: Option<&str>,
    program_version: &str,
) -> String {
    // The QTH Nickname goes IN THE RECORD — eQSL's ImportADIF spec places
    // `APP_EQSL_QTH_NICKNAME` "at the record level", not the header — inserted just
    // before this record's `<eor>`. Without it, an account with several QTH profiles
    // under one callsign refuses the upload outright (field report, 2026-09-01).
    let record = record_adif.trim_end();
    let record = match qth_nickname.map(str::trim).filter(|n| !n.is_empty()) {
        Some(nick) => {
            let lower = record.to_ascii_lowercase();
            match lower.rfind("<eor>") {
                Some(i) => format!(
                    "{}<APP_EQSL_QTH_NICKNAME:{}>{}{}",
                    &record[..i],
                    nick.len(),
                    nick,
                    &record[i..]
                ),
                // A record without <eor> is malformed anyway; append rather than lose
                // the nickname.
                None => format!("{record}<APP_EQSL_QTH_NICKNAME:{}>{nick}", nick.len()),
            }
        }
        None => record.to_string(),
    };
    let payload = format!(
        "Nexus eQSL upload\n<PROGRAMID:5>Nexus\n<PROGRAMVERSION:{}>{}\n<EQSL_USER:{}>{}\n\
         <EQSL_PSWD:{}>{}\n<EOH>\n{}\n",
        program_version.len(),
        program_version,
        user.len(),
        user,
        pswd.len(),
        pswd,
        record,
    );
    format!("ADIFData={}", pct(&payload))
}

/// Classify an `ImportADIF.cfm` response by its documented markers: the outcome, and for a
/// refusal the class of its reason ([`crate::logbook::UploadDetail`], Nexus's own words, never
/// eQSL's). `None` for a transient "system is down" (leave the QSO unstamped for a clean retry,
/// matching the LoTW/ClubLog convention). Order matters: the account refusals, auth and transient
/// are checked before the duplicate/added markers.
pub fn classify_upload(
    html: &str,
) -> Option<(
    crate::logbook::UploadOutcome,
    Option<crate::logbook::UploadDetail>,
)> {
    use crate::logbook::{UploadDetail as D, UploadOutcome as U};
    let s = html.to_ascii_lowercase();
    // Refused for the ACCOUNT, not the login: the login matched, and no single account of it
    // takes this contact. eQSL's ImportADIF spec documents both: "No match on eQSL_User/eQSL_Pswd
    // for date yyyymmdd hh:mm" (none of the call's accounts covers the contact's date) and
    // "Multiple accounts match eQSL_User/eQSL_Pswd for date …" (two do, and the upload names
    // neither); a QTH Nickname that names none of them is refused as "No match on
    // APP_EQSL_QTH_NICKNAME". Checked before the login because the dates refusal holds the bad
    // login's own words. The note "Records were posted to multiple accounts" is no refusal, which
    // is why the second test reads "multiple accounts match".
    if s.contains("no match on eqsl_user") && s.contains("for date") {
        return Some((U::Rejected, Some(D::AccountDates)));
    }
    if s.contains("multiple accounts match") || s.contains("no match on app_eqsl_qth_nickname") {
        return Some((U::Rejected, Some(D::QthNickname)));
    }
    // Auth failures (fatal): bad/missing credentials.
    if s.contains("no match on eqsl_user")
        || s.contains("missing eqsl_user")
        || s.contains("missing eqsl_pswd")
    {
        return Some((U::AuthFail, Some(D::Credentials)));
    }
    // System down → transient; don't stamp so the next attempt retries cleanly.
    if s.contains("system is down") || (s.contains("error:") && s.contains("down")) {
        return None;
    }
    // Duplicate (benign — already on file at eQSL).
    if s.contains("duplicate") {
        return Some((U::Duplicate, None));
    }
    // "Result: x out of y records added" — accepted iff x > 0; none added is this record refused.
    if let Some(added) = parse_added_count(&s) {
        return Some(if added > 0 {
            (U::Accepted, None)
        } else {
            (U::Rejected, Some(D::RecordRefused))
        });
    }
    // Any other "Error:" or unrecognized body → a definitive bounce, with no class claimed for
    // it: none of them says what this was, and eQSL's own words are never kept.
    Some((U::Rejected, None))
}

/// Pull the leading integer out of a lowercased `result: <x> out of …` line.
fn parse_added_count(lower: &str) -> Option<u32> {
    let after = &lower[lower.find("result:")? + "result:".len()..];
    let digits: String = after
        .trim_start()
        .chars()
        .take_while(|c| c.is_ascii_digit())
        .collect();
    digits.parse().ok()
}

// ----- Settings ▸ Test: a read-only sign-in ----------------------------------

/// The `RcvdSince` a Test asks with: the last minute of the range eQSL's `DownloadInBox` spec
/// gives the parameter ("01/01/1900 - 12/31/2078"), so no card can be in the answer.
const LOGIN_TEST_SINCE: &str = "207812312359";

/// What eQSL's InBox page says when the login is good and nothing matches.
const NO_ENTRIES: &str = "you have no log entries";

/// Build the URL of a Test of the eQSL login: step 1 of the InBox download, signed in the same
/// way (username, password and QTH Nickname, as the download sends them), asked for the cards
/// received after the last date eQSL takes. Only step 1 is made; the `.adi` it may link to is
/// never fetched. A read: it uploads nothing and changes nothing. The returned URL carries the
/// password — never log it.
pub fn build_login_test_url(username: &str, password: &str, qth_nickname: &str) -> String {
    build_inbox_url(&EqslQuery {
        username: username.trim().to_string(),
        password: password.to_string(),
        rcvd_since: Some(LOGIN_TEST_SINCE.to_string()),
        qth_nickname: Some(qth_nickname.to_string()),
    })
}

/// What eQSL's step-1 page `html` says about the login: the built page, or its "no log entries"
/// page, is a good login; a line beginning `Error:` is eQSL's refusal, in its words (eQSL answers
/// an unknown call "Error: No such Callsign found", HTTP 200). The line comes back whole: the
/// caller masks the password in all of it first, and only then cuts it to length
/// (`login_check::capped`).
pub fn classify_login_test(html: &str) -> crate::login_check::LoginCheck {
    use crate::login_check::{page_lines, LoginCheck};
    let lower = html.to_ascii_lowercase();
    if is_built_page(html) || lower.contains(NO_ENTRIES) {
        return LoginCheck::Accepted;
    }
    match page_lines(html)
        .into_iter()
        .find(|line| line.to_ascii_lowercase().starts_with("error:"))
    {
        Some(words) => LoginCheck::Refused(words),
        None => LoginCheck::Unrecognised(None),
    }
}

#[cfg(test)]
mod login_test_tests {
    use super::*;
    use crate::login_check::LoginCheck;

    /// The Test is step 1 of the InBox download, signed in as the download is, with the QTH
    /// Nickname, asked for nothing: never the upload endpoint.
    #[test]
    fn the_test_asks_step_one_of_the_inbox_for_nothing() {
        let url = build_login_test_url(" W9TST ", "p@ss w&rd", "Home QTH");
        assert_eq!(
            url,
            "https://www.eqsl.cc/qslcard/DownloadInBox.cfm?UserName=W9TST&Password=p%40ss%20w%26rd\
             &QTHNickname=Home%20QTH&RcvdSince=207812312359"
        );
        assert!(!url.contains("ImportADIF"), "never the upload endpoint");
        // Control: the upload endpoint is a different URL, so the check above can fail.
        assert!(EQSL_IMPORT_URL.contains("ImportADIF"));
        // No nickname is no parameter, as the download sends it.
        assert!(!build_login_test_url("W9TST", "x", " ").contains("QTHNickname"));
    }

    #[test]
    fn the_test_reads_the_built_page_and_the_empty_inbox_as_a_good_login() {
        assert_eq!(
            classify_login_test("<html>Your ADIF log file has been built</html>"),
            LoginCheck::Accepted
        );
        assert_eq!(
            classify_login_test("<html><body>You have no log entries</body></html>"),
            LoginCheck::Accepted
        );
    }

    /// eQSL's refusal comes through in its words; the page's scripts never do.
    #[test]
    fn the_test_reads_an_error_line_as_a_refusal_in_eqsls_words() {
        let page = "<html><head><title>Download InBox - eQSL.cc</title>\
            <script>if (x) alert('Error: from a script');</script></head>\
            <body><H3>Error: No such Callsign found</H3></body></html>";
        assert_eq!(
            classify_login_test(page),
            LoginCheck::Refused("Error: No such Callsign found".into())
        );
        // A long line comes back whole, for the caller to mask before it cuts it.
        let long = format!("Error: {}", "x".repeat(1000));
        assert_eq!(
            classify_login_test(&format!("<H3>{long}</H3>")),
            LoginCheck::Refused(long)
        );
        // Control: a page with no error line is not called a bad login.
        assert_eq!(
            classify_login_test("<html><body>Please try later</body></html>"),
            LoginCheck::Unrecognised(None)
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn q() -> EqslQuery {
        EqslQuery {
            qth_nickname: None,
            username: "KD9TAW".into(),
            password: "p@ss w&rd?1".into(),
            rcvd_since: None,
        }
    }

    #[test]
    fn url_encodes_secrets() {
        let url = build_inbox_url(&q());
        assert!(url.starts_with("https://www.eqsl.cc/qslcard/DownloadInBox.cfm?"));
        assert!(url.contains("UserName=KD9TAW"));
        // & ? space must be percent-encoded so they can't break/inject params.
        assert!(url.contains("Password=p%40ss%20w%26rd%3F1"));
        assert!(!url.contains("p@ss w&rd?1"));
    }

    #[test]
    fn url_includes_rcvd_since_when_set() {
        let url = build_inbox_url(&EqslQuery {
            qth_nickname: None,
            rcvd_since: Some("202606050000".into()),
            ..q()
        });
        assert!(url.contains("RcvdSince=202606050000"));
    }

    /// An empty cursor (the first sync, a changed username, a cleared log) asks for the whole
    /// InBox in so many words, from 1900: the request Logbook ▸ Check confirmations sends. eQSL's
    /// spec gives no meaning to a request that leaves `RcvdSince` out. A cursor that is set is
    /// sent as it is.
    #[test]
    fn an_empty_cursor_asks_for_the_whole_inbox_from_1900() {
        let check = build_inbox_url(&EqslQuery {
            rcvd_since: Some(WHOLE_INBOX_SINCE.into()),
            ..q()
        });
        for since in [None, Some(""), Some("   ")] {
            let url = build_inbox_url(&EqslQuery {
                rcvd_since: since.map(String::from),
                ..q()
            });
            assert_eq!(url, check, "cursor {since:?}: the check's request");
            assert!(url.ends_with("&RcvdSince=190001010000"), "cursor {since:?}");
        }
        let url = build_inbox_url(&EqslQuery {
            rcvd_since: Some("202606050000".into()),
            ..q()
        });
        assert!(url.ends_with("&RcvdSince=202606050000"));
        assert_eq!(url.matches("RcvdSince=").count(), 1, "the cursor alone");
    }

    #[test]
    fn debug_redacts_password() {
        let dbg = format!("{:?}", q());
        assert!(dbg.contains("<redacted>"));
        assert!(!dbg.contains("p@ss"));
    }

    /// eQSL's refusal of the login is called one, in either of its wordings.
    #[test]
    fn a_refused_eqsl_login_is_called_one() {
        let refused = Err(
            "eQSL did not accept your username or password. Check the eQSL \
                           username and password in Settings (your eQSL website login).",
        );
        assert_eq!(
            not_built_answer("<html><H3>Error: No such Username/Password found</H3></html>"),
            refused
        );
        // An unknown username, as eQSL answers it.
        assert_eq!(
            not_built_answer("<html><body><H3>Error: No such Callsign found</H3></body></html>"),
            refused
        );
    }

    /// A good login with nothing in the range is the InBox with no cards, not a failure: the
    /// file every reader of the download takes as eQSL's, whole, and empty.
    #[test]
    fn eqsl_saying_no_log_entries_is_an_empty_inbox() {
        assert_eq!(
            not_built_answer("<html><body>You have no log entries</body></html>"),
            Ok(EMPTY_INBOX)
        );
        assert!(is_eqsl_adif(EMPTY_INBOX), "read as eQSL's file");
        assert!(is_complete_eqsl_body(EMPTY_INBOX), "read as whole");
        assert!(
            !EMPTY_INBOX.to_ascii_lowercase().contains("<eor>"),
            "no cards"
        );
    }

    /// Control: a page that is neither (maintenance, an unknown error) is still a failure, and
    /// blames neither way.
    #[test]
    fn an_unrecognised_eqsl_page_blames_neither_way() {
        for page in [
            "<html><body>eQSL is down for maintenance. Please try later.</body></html>",
            "<html><body><H3>Error: Something else went wrong</H3></body></html>",
            "",
        ] {
            let msg = not_built_answer(page).expect_err(page);
            assert!(
                msg.starts_with("eQSL answered with a page that isn't the download"),
                "{msg}"
            );
            assert!(!msg.contains("did not accept"), "{msg}");
            assert!(!msg.contains("username/password"), "{msg}");
            assert!(!msg.contains("are fine"), "{msg}");
        }
    }

    #[test]
    fn built_page_detected_case_insensitively() {
        assert!(is_built_page(
            "<html>...Your ADIF log file has been built...</html>"
        ));
        assert!(!is_built_page(
            "<html>Error: No such Username/Password found</html>"
        ));
    }

    #[test]
    fn extracts_adi_link_not_txt() {
        let html = "<p>Your ADIF log file has been built</p>\
<A HREF=\"../downloadedfiles/AB1CD_5.txt\">.TXT file</A>\
<A HREF=\"../downloadedfiles/AB1CD_5.adi\">.ADI file</A>";
        assert_eq!(
            extract_adi_href(html).as_deref(),
            Some("../downloadedfiles/AB1CD_5.adi")
        );
        assert_eq!(extract_adi_href("<html>no links here</html>"), None);
    }

    const REQ: &str = "https://www.eqsl.cc/qslcard/DownloadInBox.cfm?UserName=AB1CD&Password=x";

    #[test]
    fn resolve_forces_https_on_absolute_http_href() {
        // The documented CQRLOG form: an absolute http:// download URL.
        assert_eq!(
            resolve_download_url(REQ, "http://www.eqsl.cc/qslcard/downloadedfiles/X.adi")
                .as_deref(),
            Some("https://www.eqsl.cc/qslcard/downloadedfiles/X.adi")
        );
    }

    #[test]
    fn resolve_handles_relative_dotdot_root_and_protocol_relative() {
        // ../ pops the qslcard segment → DownloadedFiles above QSLCard (2019 move).
        assert_eq!(
            resolve_download_url(REQ, "../downloadedfiles/X.adi").as_deref(),
            Some("https://www.eqsl.cc/downloadedfiles/X.adi")
        );
        // plain relative resolves against the request dir.
        assert_eq!(
            resolve_download_url(REQ, "downloadedfiles/X.adi").as_deref(),
            Some("https://www.eqsl.cc/qslcard/downloadedfiles/X.adi")
        );
        // root-relative.
        assert_eq!(
            resolve_download_url(REQ, "/downloadedfiles/X.adi").as_deref(),
            Some("https://www.eqsl.cc/downloadedfiles/X.adi")
        );
        // protocol-relative.
        assert_eq!(
            resolve_download_url(REQ, "//www.eqsl.cc/downloadedfiles/X.adi").as_deref(),
            Some("https://www.eqsl.cc/downloadedfiles/X.adi")
        );
    }

    #[test]
    fn resolve_rejects_cross_host_hrefs() {
        // Defense-in-depth: a hostile/MITM'd built-page href to another host must
        // NOT be fetched, in any form.
        assert_eq!(resolve_download_url(REQ, "http://evil.com/x.adi"), None);
        assert_eq!(resolve_download_url(REQ, "https://evil.com/x.adi"), None);
        assert_eq!(resolve_download_url(REQ, "//evil.com/x.adi"), None);
        assert_eq!(
            resolve_download_url(REQ, "https://eqsl.cc.evil.com/x.adi"),
            None
        );
        // A real eqsl.cc subdomain is allowed.
        assert_eq!(
            resolve_download_url(REQ, "https://www.eqsl.cc/x.adi").as_deref(),
            Some("https://www.eqsl.cc/x.adi")
        );
    }

    const EQSL_ADIF: &str = "ADIF 3 Export from eQSL.cc\n\
<PROGRAMID:21>eQSL.cc DownloadInBox <ADIF_Ver:5>3.1.6 <EOH>\n\
<CALL:5>W1AW/4 <BAND:3>20m <MODE:3>FT8 <EQSL_QSL_RCVD:1>Y <EOR>\n";

    const EQSL_ADIF_CURRENT: &str = "Received eQSLs for KR8MER\n\
for QSOs between 01-Jan-1999 and 31-Dec-2030\n\
Generated on Tuesday, August 25, 2026 at 22:21:51 PM UTC\n\
<PROGRAMID:21>eQSL.cc DownloadInBox\n\
<ADIF_Ver:5>3.1.6\n\
<EOH>\n\
<CALL:5>KC4WQ<QSO_DATE:8:D>20260808<BAND:3>40M<MODE:3>FT8<EQSL_QSL_RCVD:1>Y <EOR>\n";

    #[test]
    fn is_eqsl_adif_accepts_real_and_rejects_html() {
        assert!(is_eqsl_adif(EQSL_ADIF));
        assert!(is_eqsl_adif(EQSL_ADIF_CURRENT));
        // Reject an HTML page even when its chrome mentions the product name and
        // embeds ADIF-looking markers. Real eQSL exports begin with plain text;
        // HTML/error responses begin with '<'.
        assert!(!is_eqsl_adif(
            "<html><title>eQSL.cc DownloadInBox</title><body><PROGRAMID:21>eQSL.cc DownloadInBox <eoh> err</body></html>"
        ));
    }

    #[test]
    fn complete_body_detection() {
        assert!(is_complete_eqsl_body(EQSL_ADIF)); // ends in <EOR>
                                                   // Empty InBox (header only, no records) is valid + complete.
        let empty = "ADIF 3 Export from eQSL.cc\n<PROGRAMID:21>eQSL.cc DownloadInBox <EOH>\n";
        assert!(is_complete_eqsl_body(empty));
        // Truncated mid-record → incomplete (must not advance the cursor).
        let truncated = "<PROGRAMID:21>eQSL.cc DownloadInBox <EOH>\n<CALL:5>W1AW/4 <BAND:3>20m";
        assert!(!is_complete_eqsl_body(truncated));
        // No header at all → not complete.
        assert!(!is_complete_eqsl_body("<html>error</html>"));
    }

    /// eQSL's header is found off its TAGS, never off the text `<eoh>`. A body with no header is
    /// not a complete download even when a contact's note says `<EOH>`, and a header-less body is
    /// not taken for eQSL's file on the strength of such a note. A real header followed by such a
    /// note, uppercase or lowercase, is still whole.
    #[test]
    fn an_eoh_inside_a_value_is_not_the_downloads_header() {
        let headless = "Received eQSLs for K2DEF\n<PROGRAMID:21>eQSL.cc DownloadInBox\n\
                        <CALL:4>W1AW<NOTES:5><EOH><BAND:3>20m<EOR>\n";
        assert!(!is_eqsl_adif(headless), "no header, not eQSL's file");
        assert!(!is_complete_eqsl_body(headless), "no header, not whole");
        assert!(!is_complete_eqsl_body(
            "<CALL:4>W1AW<NOTES:5><eoh><BAND:3>20m<EOR>\n"
        ));
        for eoh in ["<EOH>", "<eoh>"] {
            let headed = format!(
                "Received eQSLs for K2DEF\n<PROGRAMID:21>eQSL.cc DownloadInBox\n{eoh}\n\
                 <CALL:4>W1AW<NOTES:5><EOH><BAND:3>20m<EOR>\n"
            );
            assert!(is_eqsl_adif(&headed), "{eoh}");
            assert!(is_complete_eqsl_body(&headed), "{eoh}");
            // Cut off in the record after the header: not whole.
            let cut = &headed[..headed.len() - 7];
            assert!(!is_complete_eqsl_body(cut), "{eoh}");
        }
    }

    /// `ADIFData`'s payload, percent-decoded as eQSL reads it.
    fn payload(body: &str) -> String {
        let encoded = body.strip_prefix("ADIFData=").expect("one ADIFData field");
        let bytes = encoded.as_bytes();
        let mut out = Vec::with_capacity(bytes.len());
        let mut i = 0;
        while i < bytes.len() {
            if bytes[i] == b'%' {
                out.push(u8::from_str_radix(&encoded[i + 1..i + 3], 16).expect("hex"));
                i += 3;
            } else {
                out.push(bytes[i]);
                i += 1;
            }
        }
        String::from_utf8(out).expect("UTF-8")
    }

    /// ★ Every upload names the program that sent it. eQSL's developer page asks client programs
    /// for "LOG_PGM or PROGRAMID in the header", and ImportADIF answers an upload without one
    /// "Caution: ProgramID or Logger not found". The version rides beside it, its length counted
    /// in bytes like every ADIF field's, and neither reaches the record.
    #[test]
    fn an_upload_names_nexus_in_its_header() {
        let body = build_upload_body(
            "KD9TAW",
            "pw",
            "<CALL:4>W1AW <BAND:3>20m <eor>",
            None,
            "1.18.0-test1",
        );
        let sent = payload(&body);
        let (header, record) = sent.split_once("<EOH>").expect("a header");
        assert!(header.contains("<PROGRAMID:5>Nexus\n"), "{header}");
        assert!(
            header.contains("<PROGRAMVERSION:12>1.18.0-test1\n"),
            "{header}"
        );
        assert!(!record.contains("PROGRAM"), "{record}");
        // The credentials are where they were.
        assert!(
            header.contains("<EQSL_USER:6>KD9TAW\n<EQSL_PSWD:2>pw\n"),
            "{header}"
        );
    }

    #[test]
    fn upload_body_carries_creds_in_header_and_encodes() {
        let body = build_upload_body(
            "KD9TAW",
            "p@ss&1",
            "<CALL:5>W1AW/4 <BAND:3>20m <EOR>",
            None,
            "1.18.0",
        );
        assert!(body.starts_with("ADIFData="));
        // Credentials are inside the encoded ADIF header (length-prefixed), never raw.
        assert!(body.contains("EQSL_USER%3A6%3EKD9TAW"));
        assert!(!body.contains("p@ss&1"), "password must be percent-encoded");
        assert!(body.contains("p%40ss%261"));
        // The record + EOH survive (encoded).
        assert!(body.contains("%3CEOH%3E"));
        assert!(body.to_uppercase().contains("W1AW")); // call present (unreserved)
    }

    #[test]
    fn classify_upload_covers_documented_markers() {
        use crate::logbook::{UploadDetail as D, UploadOutcome as U};
        assert_eq!(
            classify_upload("Result: 1 out of 1 records added"),
            Some((U::Accepted, None))
        );
        assert_eq!(
            classify_upload("Result: 0 out of 1 records added"),
            Some((U::Rejected, Some(D::RecordRefused)))
        );
        assert_eq!(
            classify_upload("Warning: Y=2026 M=06 D=07 Bad record: Duplicate"),
            Some((U::Duplicate, None))
        );
        assert_eq!(
            classify_upload("Error: No match on eQSL_User/eQSL_Pswd"),
            Some((U::AuthFail, Some(D::Credentials)))
        );
        assert_eq!(
            classify_upload("Error: Missing eQSL_Pswd"),
            Some((U::AuthFail, Some(D::Credentials)))
        );
        // System down → transient, no stamp.
        assert_eq!(
            classify_upload("Error: The system is down until 1200Z"),
            None
        );
        // Unrecognized → a definitive bounce, with no reason claimed for it.
        assert_eq!(
            classify_upload("Error: something odd"),
            Some((U::Rejected, None))
        );
    }

    /// An `ImportADIF.cfm` answer as eQSL's page carries it: `lines`, one to a `<BR>`.
    fn answer(lines: &[&str]) -> String {
        format!(
            "<HTML><HEAD><TITLE>eQSL.cc ADIF Import</TITLE></HEAD><BODY>\n{}<BR>\n</BODY></HTML>\n",
            lines.join("<BR>\n")
        )
    }

    /// ★ A contact outside the dates of the operator's eQSL account is not a bad login. eQSL's
    /// ImportADIF spec answers it `Error: No match on eQSL_User/eQSL_Pswd for date yyyymmdd
    /// hh:mm`, "due to multiple accounts with different dates", and that text holds the bad
    /// login's own, `No match on eQSL_User/eQSL_Pswd`. Read as the login, every contact of an
    /// older log dated before the account's start said "login invalid" and sent the operator to
    /// re-enter a password that was right.
    #[test]
    fn a_contact_outside_the_accounts_dates_is_not_a_bad_login() {
        use crate::logbook::{UploadDetail as D, UploadOutcome as U};
        let dates = answer(&[
            "Information: Received 266 bytes",
            "Error: No match on eQSL_User/eQSL_Pswd for date 20190314 18:22",
            "Result: 0 out of 1 records added",
        ]);
        assert_eq!(
            classify_upload(&dates),
            Some((U::Rejected, Some(D::AccountDates))),
            "refused for the account's dates, and the login worked"
        );
        // Controls: the bad login itself and the missing credentials still read as the login.
        assert_eq!(
            classify_upload(&answer(&[
                "Error: No match on eQSL_User/eQSL_Pswd",
                "Result: 0 out of 1 records added",
            ])),
            Some((U::AuthFail, Some(D::Credentials)))
        );
        assert_eq!(
            classify_upload(&answer(&["Error: Missing eQSL_User"])),
            Some((U::AuthFail, Some(D::Credentials)))
        );
    }

    /// ★ An answer that cannot place the contact in one of the operator's accounts says the QTH
    /// Nickname. eQSL refuses `Multiple accounts match eQSL_User/eQSL_Pswd for date …` when two
    /// of a call's accounts cover the contact's date and the upload names neither, and `No match
    /// on APP_EQSL_QTH_NICKNAME` when the nickname it names is none of them. Both read as a bare
    /// "rejected" that never said the fix.
    #[test]
    fn an_answer_that_names_no_one_account_says_the_qth_nickname() {
        use crate::logbook::{UploadDetail as D, UploadOutcome as U};
        for refusal in [
            "Error: Multiple accounts match eQSL_User/eQSL_Pswd for date 20261001 18:00",
            "Error: NO MATCH ON APP_EQSL_QTH_NICKNAME",
        ] {
            assert_eq!(
                classify_upload(&answer(&[refusal, "Result: 0 out of 1 records added"])),
                Some((U::Rejected, Some(D::QthNickname))),
                "{refusal}"
            );
        }
        // Control: eQSL's note that an upload went to more than one account is no refusal.
        let posted = answer(&[
            "Information: Records were posted to multiple accounts for callsign K2DEF",
            "Result: 1 out of 1 records added",
        ]);
        assert_eq!(classify_upload(&posted), Some((U::Accepted, None)));
    }

    #[test]
    fn rcvd_since_floors_to_the_minute() {
        // 1_780_617_600 = 2026-06-05T00:00:00Z (a minute boundary).
        assert_eq!(format_rcvd_since(1_780_617_600), "202606050000");
        // Flooring (epoch-independent): +0..59s stays in the same minute, never
        // rounds up; crossing 60s advances exactly one minute.
        let base = format_rcvd_since(1_780_617_600);
        assert_eq!(format_rcvd_since(1_780_617_600 + 59), base);
        assert_eq!(format_rcvd_since(1_780_617_600 + 60), "202606050001");
    }

    /// The QTH Nickname, both surfaces, spelled as eQSL's own specs spell them:
    /// `QTHNickname` on DownloadInBox.cfm ("if not logged in, if multiple accounts
    /// with same callsign"), and `APP_EQSL_QTH_NICKNAME` at the RECORD level on
    /// ImportADIF. An account with several QTH profiles fails outright without them
    /// (field report); an account without one must see byte-identical output.
    #[test]
    fn qth_nickname_reaches_both_surfaces_only_when_set() {
        let mut query = q();
        query.qth_nickname = Some("HomeQTH".into());
        let url = build_inbox_url(&query);
        assert!(url.contains("&QTHNickname=HomeQTH"), "{url}");
        // …and encoded when it needs it.
        query.qth_nickname = Some("My QTH".into());
        assert!(build_inbox_url(&query).contains("&QTHNickname=My%20QTH"));

        let body = build_upload_body(
            "KD9TAW",
            "pw",
            "<CALL:4>W1AW <eor>",
            Some("HomeQTH"),
            "1.18.0",
        );
        let decoded = body
            .replace("%3C", "<")
            .replace("%3E", ">")
            .replace("%3A", ":");
        assert!(
            decoded.contains("<APP_EQSL_QTH_NICKNAME:7>HomeQTH<eor>"),
            "the nickname must sit at record level, before <eor>: {decoded}"
        );

        // Unset: no nickname anywhere in the body — single-profile accounts must
        // see no nickname at all.
        let plain = build_upload_body("KD9TAW", "pw", "<CALL:4>W1AW <eor>", None, "1.18.0");
        assert!(!plain.to_ascii_lowercase().contains("nickname"));
    }
}
