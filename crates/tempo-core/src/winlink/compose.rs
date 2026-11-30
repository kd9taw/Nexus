//! Turning what the operator typed into a B2 message, or saying why it cannot be one.
//!
//! The rules here are the ones the Open B2F document states for a message's address header
//! (winlink.org/B2F): the `Mid:` is at most twelve characters and comes first, the `Date:` is UTC
//! as `YYYY/MM/DD HH:MM`, there is at least one `To:`, the `Subject:` is at most 128 characters,
//! the header is ASCII, and the body "may not be empty" and "is limited to ASCII characters".
//!
//! **A refusal here, not a repair.** Silently replacing an accented letter would send the operator
//! a different message from the one on their screen. [`ComposeError`] names the field, and the
//! operator decides what to type instead.
//!
//! Attachments and forms are not composed here. [`super::message`] already carries attachments;
//! this module only has no way to ask for one yet.
//!
//! ⚠️ **Unproven against a live CMS:** the `SMTP:` address form, whether `Mbo:` is what a client
//! should send, and whether the CMS really holds a client to ASCII. See the header of
//! [`super::b2f`] for what "unproven" means until a real capture exists.

use md5::{Digest, Md5};

use super::message::Message;

/// The longest `Subject:` the B2F document allows.
pub const MAX_SUBJECT: usize = 128;
/// The length of a MID this station generates, which is the document's maximum.
pub const MID_LEN: usize = 12;

/// What the operator typed. The sender is the account the session will log in with.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Draft {
    /// The callsign this message is from.
    pub from: String,
    /// Recipients: callsigns or internet addresses.
    pub to: Vec<String>,
    /// Copies: callsigns or internet addresses.
    pub cc: Vec<String>,
    /// The subject.
    pub subject: String,
    /// The body, with whatever line endings the text box produced.
    pub body: String,
}

/// Why a draft cannot be sent. [`ComposeError::token`] is what crosses to the UI, which owns the
/// words: English written in Rust would reach the screen untranslated.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ComposeError {
    /// The sender is not a usable callsign.
    BadFrom,
    /// There is no `To:` at all.
    NoRecipient,
    /// A `To:` or `Cc:` is neither a callsign nor an internet address.
    BadAddress,
    /// The subject is empty.
    NoSubject,
    /// The subject is over [`MAX_SUBJECT`].
    LongSubject,
    /// The subject has a character outside printable ASCII.
    SubjectNotAscii,
    /// The body is empty.
    NoBody,
    /// The body has a character outside ASCII.
    BodyNotAscii,
}

impl ComposeError {
    /// The token the UI switches on.
    pub fn token(self) -> &'static str {
        match self {
            ComposeError::BadFrom => "badFrom",
            ComposeError::NoRecipient => "noRecipient",
            ComposeError::BadAddress => "badAddress",
            ComposeError::NoSubject => "noSubject",
            ComposeError::LongSubject => "longSubject",
            ComposeError::SubjectNotAscii => "subjectNotAscii",
            ComposeError::NoBody => "noBody",
            ComposeError::BodyNotAscii => "bodyNotAscii",
        }
    }
}

/// Every [`ComposeError::token`], so the UI's table can be checked against them.
pub const COMPOSE_ERROR_TOKENS: [&str; 8] = [
    "badFrom",
    "noRecipient",
    "badAddress",
    "noSubject",
    "longSubject",
    "subjectNotAscii",
    "noBody",
    "bodyNotAscii",
];

/// A callsign or tactical address: letters, digits, `-` and `/`, starting with a letter or digit.
fn is_call(text: &str) -> bool {
    !text.is_empty()
        && text.as_bytes()[0].is_ascii_alphanumeric()
        && text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'/')
}

/// One address as a `To:` or `Cc:` value.
///
/// A callsign goes in upper case. `CALL@winlink.org` is that callsign, because the document
/// reserves `SMTP:` for what is not a winlink.org address, and anything else with an `@` takes that
/// prefix with its case untouched. A value already carrying the prefix is accepted as written.
fn wire_address(typed: &str) -> Result<String, ComposeError> {
    let typed = typed.trim();
    let bare = match typed.get(..5) {
        Some(prefix) if prefix.eq_ignore_ascii_case("SMTP:") => typed[5..].trim(),
        _ => typed,
    };
    let Some((user, host)) = bare.split_once('@') else {
        if bare.len() == typed.len() && is_call(bare) {
            return Ok(bare.to_ascii_uppercase());
        }
        return Err(ComposeError::BadAddress);
    };
    let printable = |t: &str| t.bytes().all(|b| b.is_ascii_graphic() && b != b'@');
    if user.is_empty() || !host.contains('.') || !printable(user) || !printable(host) {
        return Err(ComposeError::BadAddress);
    }
    if host.eq_ignore_ascii_case("winlink.org") && is_call(user) {
        return Ok(user.to_ascii_uppercase());
    }
    Ok(format!("SMTP:{bare}"))
}

/// The `Date:` value: UTC, `YYYY/MM/DD HH:MM`.
fn wire_date(unix: i64) -> String {
    let (y, m, d, hh, mm, _) = crate::logbook::datetime_utc(unix.max(0) as u64);
    format!("{y:04}/{m:02}/{d:02} {hh:02}:{mm:02}")
}

/// Generates a MID: [`MID_LEN`] upper-case hex characters from who is sending, when, and which try
/// this is. The caller retries with the next `attempt` if the MID is already on disk.
pub fn new_mid(from: &str, unix_nanos: u128, attempt: u32) -> Vec<u8> {
    let mut hash = Md5::new();
    hash.update(from.as_bytes());
    hash.update(unix_nanos.to_le_bytes());
    hash.update(attempt.to_le_bytes());
    let digest = hash.finalize();
    digest
        .iter()
        .flat_map(|b| format!("{b:02X}").into_bytes())
        .take(MID_LEN)
        .collect()
}

/// Builds the message, or says which field stops it.
pub fn build(draft: &Draft, mid: Vec<u8>, now_unix: i64) -> Result<Message, ComposeError> {
    let from = draft.from.trim().to_ascii_uppercase();
    if !is_call(&from) {
        return Err(ComposeError::BadFrom);
    }
    let to = draft
        .to
        .iter()
        .filter(|a| !a.trim().is_empty())
        .map(|a| wire_address(a))
        .collect::<Result<Vec<_>, _>>()?;
    if to.is_empty() {
        return Err(ComposeError::NoRecipient);
    }
    let cc = draft
        .cc
        .iter()
        .filter(|a| !a.trim().is_empty())
        .map(|a| wire_address(a))
        .collect::<Result<Vec<_>, _>>()?;

    let subject = draft.subject.trim();
    if subject.is_empty() {
        return Err(ComposeError::NoSubject);
    }
    if !subject.bytes().all(|b| (0x20..0x7f).contains(&b)) {
        return Err(ComposeError::SubjectNotAscii);
    }
    if subject.len() > MAX_SUBJECT {
        return Err(ComposeError::LongSubject);
    }

    if draft.body.trim().is_empty() {
        return Err(ComposeError::NoBody);
    }
    if !draft.body.is_ascii() {
        return Err(ComposeError::BodyNotAscii);
    }
    let body = draft
        .body
        .replace("\r\n", "\n")
        .replace('\r', "\n")
        .replace('\n', "\r\n");

    let mut headers = vec![
        (b"Date".to_vec(), wire_date(now_unix).into_bytes()),
        (b"Type".to_vec(), b"Private".to_vec()),
        (b"From".to_vec(), from.clone().into_bytes()),
    ];
    headers.extend(to.into_iter().map(|a| (b"To".to_vec(), a.into_bytes())));
    headers.extend(cc.into_iter().map(|a| (b"Cc".to_vec(), a.into_bytes())));
    headers.push((b"Subject".to_vec(), subject.as_bytes().to_vec()));
    headers.push((b"Mbo".to_vec(), from.into_bytes()));
    Ok(Message {
        mid,
        headers: headers.into_iter().collect(),
        body: body.into_bytes(),
        attachments: Vec::new(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::winlink::message::{assemble_b2, parse_b2};

    fn draft() -> Draft {
        Draft {
            from: "n0call".into(),
            to: vec!["w1aw".into()],
            cc: Vec::new(),
            subject: "Hello".into(),
            body: "line one\nline two".into(),
        }
    }

    fn values(msg: &Message, name: &[u8]) -> Vec<String> {
        msg.headers
            .iter()
            .filter(|(n, _)| *n == name)
            .map(|(_, v)| String::from_utf8_lossy(v).into_owned())
            .collect()
    }

    #[test]
    fn a_draft_becomes_the_header_the_document_describes() {
        // 2026-11-06 12:34:00 UTC.
        let msg = build(&draft(), b"ABCDEF123456".to_vec(), 1_793_968_440).unwrap();
        let wire = assemble_b2(&msg).unwrap();
        let text = String::from_utf8_lossy(&wire).into_owned();
        assert!(
            text.starts_with("Mid: ABCDEF123456\r\n"),
            "Mid first: {text}"
        );
        assert_eq!(values(&msg, b"Date"), ["2026/11/06 12:34"]);
        assert_eq!(values(&msg, b"Type"), ["Private"]);
        assert_eq!(values(&msg, b"From"), ["N0CALL"]);
        assert_eq!(values(&msg, b"To"), ["W1AW"]);
        assert_eq!(values(&msg, b"Subject"), ["Hello"]);
        assert_eq!(parse_b2(&wire).unwrap(), msg, "it round-trips");
    }

    #[test]
    fn every_line_ending_the_text_box_can_produce_becomes_crlf() {
        for body in ["a\nb", "a\r\nb", "a\rb"] {
            let d = Draft {
                body: body.into(),
                ..draft()
            };
            let msg = build(&d, b"M".to_vec(), 0).unwrap();
            assert_eq!(msg.body, b"a\r\nb", "{body:?}");
        }
    }

    #[test]
    fn addresses_take_the_form_the_document_gives_them() {
        let cases = [
            ("w1aw", "W1AW"),
            ("w1aw-5", "W1AW-5"),
            ("w1aw@winlink.org", "W1AW"),
            ("W1AW@WINLINK.ORG", "W1AW"),
            ("Pat.Smith@example.com", "SMTP:Pat.Smith@example.com"),
            ("smtp:a@example.com", "SMTP:a@example.com"),
            ("  a@example.com ", "SMTP:a@example.com"),
        ];
        for (typed, wire) in cases {
            assert_eq!(wire_address(typed).as_deref(), Ok(wire), "{typed}");
        }
    }

    #[test]
    fn what_is_not_an_address_is_refused() {
        for typed in [
            "w1 aw",
            "a@b",
            "@example.com",
            "a@b@example.com",
            "a@é.com",
            "smtp:w1aw",
        ] {
            assert_eq!(
                wire_address(typed),
                Err(ComposeError::BadAddress),
                "{typed}"
            );
        }
    }

    #[test]
    fn each_field_that_stops_a_draft_is_named() {
        let cases: [(Draft, ComposeError); 8] = [
            (
                Draft {
                    from: " ".into(),
                    ..draft()
                },
                ComposeError::BadFrom,
            ),
            (
                Draft {
                    to: vec![" ".into()],
                    ..draft()
                },
                ComposeError::NoRecipient,
            ),
            (
                Draft {
                    cc: vec!["a b".into()],
                    ..draft()
                },
                ComposeError::BadAddress,
            ),
            (
                Draft {
                    subject: "  ".into(),
                    ..draft()
                },
                ComposeError::NoSubject,
            ),
            (
                Draft {
                    subject: "x".repeat(129),
                    ..draft()
                },
                ComposeError::LongSubject,
            ),
            (
                Draft {
                    subject: "caf\u{e9}".into(),
                    ..draft()
                },
                ComposeError::SubjectNotAscii,
            ),
            (
                Draft {
                    body: " \n".into(),
                    ..draft()
                },
                ComposeError::NoBody,
            ),
            (
                Draft {
                    body: "caf\u{e9}".into(),
                    ..draft()
                },
                ComposeError::BodyNotAscii,
            ),
        ];
        for (d, want) in cases {
            assert_eq!(build(&d, b"M".to_vec(), 0), Err(want));
            assert!(COMPOSE_ERROR_TOKENS.contains(&want.token()));
        }
        let at_limit = Draft {
            subject: "x".repeat(128),
            ..draft()
        };
        assert!(build(&at_limit, b"M".to_vec(), 0).is_ok());
    }

    #[test]
    fn a_mid_is_twelve_characters_a_mailbox_can_file_and_a_retry_changes_it() {
        let mid = new_mid("N0CALL", 123, 0);
        assert_eq!(mid.len(), MID_LEN);
        assert!(mid
            .iter()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit()));
        assert_ne!(mid, new_mid("N0CALL", 123, 1));
        assert_ne!(mid, new_mid("N0CALL", 124, 0));
        assert_ne!(mid, new_mid("W1AW", 123, 0));
    }
}
