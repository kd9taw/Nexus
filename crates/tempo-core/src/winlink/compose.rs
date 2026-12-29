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
//! **Attachments** ride along as they were picked: any file, any bytes. Their names go into a
//! `File:` header, so a name is held to what [`super::attachments::clean_name`] leaves unchanged
//! and to printable ASCII, and refused otherwise, for the same reason as the text: the name the
//! operator sees is the name that goes.
//!
//! **Size.** The server's limit on a message is reported as [`REPORTED_SERVER_LIMIT`] bytes and has
//! not been measured. Until it is, [`MEASURED_SERVER_LIMIT`] is `None` and nothing is refused for
//! size here (the screen warns at the reported figure); once a live capture measures it, a message
//! over it is refused with [`ComposeError::TooLarge`] rather than queued to be turned away. Files
//! over [`MAX_FILES_BYTES`] together are refused whatever the server's limit is.
//!
//! Forms are not composed here.
//!
//! ⚠️ **Unproven against a live CMS:** the `SMTP:` address form, whether `Mbo:` is what a client
//! should send, and whether the CMS really holds a client to ASCII. See the header of
//! [`super::b2f`] for what "unproven" means until a real capture exists.

use md5::{Digest, Md5};

use super::message::{Attachment, Message};

/// The longest `Subject:` the B2F document allows.
pub const MAX_SUBJECT: usize = 128;
/// The length of a MID this station generates, which is the document's maximum.
pub const MID_LEN: usize = 12;
/// The server's limit on one message, in bytes, as reported. **Unverified**: nobody here has
/// measured it.
pub const REPORTED_SERVER_LIMIT: usize = 120_000;
/// The server's limit once a live capture has measured it. `None` until then, and while it is
/// `None` no message is refused for its size.
pub const MEASURED_SERVER_LIMIT: Option<usize> = None;

/// The most bytes the files on one message may come to, together.
///
/// Nexus itself accepts no message over [`MAX_PROPOSAL_U_SIZE`](super::b2f::MAX_PROPOSAL_U_SIZE)
/// (8 MiB before compression), so files past that could never reach another Nexus station, and every
/// session would read and compress them again for nothing. This is that limit in a round figure the
/// screen can state, leaving about 388 kB for the text, the headers and the file names. The limit
/// before compression is the one used because the size after it is not known until the file has been
/// read, and because an original photo of several megabytes must still be taken in to be made smaller.
pub const MAX_FILES_BYTES: usize = 8_000_000;
const _: () = assert!(MAX_FILES_BYTES < super::b2f::MAX_PROPOSAL_U_SIZE as usize);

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
    /// The files picked, in order, as their names and bytes.
    pub attachments: Vec<Attachment>,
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
    /// An attachment's name is empty, not printable ASCII, or would not survive being saved as a
    /// file name unchanged (a path, a reserved device name).
    AttachmentName,
    /// The whole message is over the server's measured limit.
    TooLarge,
    /// The files come to more than [`MAX_FILES_BYTES`].
    FilesTooLarge,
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
            ComposeError::AttachmentName => "attachmentName",
            ComposeError::TooLarge => "tooLarge",
            ComposeError::FilesTooLarge => "filesTooLarge",
        }
    }
}

/// Every [`ComposeError::token`], so the UI's table can be checked against them.
pub const COMPOSE_ERROR_TOKENS: [&str; 11] = [
    "badFrom",
    "noRecipient",
    "badAddress",
    "noSubject",
    "longSubject",
    "subjectNotAscii",
    "noBody",
    "bodyNotAscii",
    "attachmentName",
    "tooLarge",
    "filesTooLarge",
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
pub(super) fn wire_address(typed: &str) -> Result<String, ComposeError> {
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

/// The wire addresses in order, without a second copy of any, or of one in `already`: an address
/// typed by hand and again as a member of a group is one recipient, however its letters are cased.
fn once_each(addresses: Vec<String>, already: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for a in addresses {
        if !already
            .iter()
            .chain(&out)
            .any(|b| b.eq_ignore_ascii_case(&a))
        {
            out.push(a);
        }
    }
    out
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

/// Refuses a message of `len` bytes over the server's limit, when that limit has been measured.
pub fn check_size(len: usize, measured: Option<usize>) -> Result<(), ComposeError> {
    match measured {
        Some(limit) if len > limit => Err(ComposeError::TooLarge),
        _ => Ok(()),
    }
}

/// A name that goes into a `File:` header as typed and is saved under the same name at the other
/// end: printable ASCII, and unchanged by [`super::attachments::clean_name`].
fn attachment_name_ok(name: &[u8]) -> bool {
    !name.is_empty()
        && name.iter().all(|b| (0x20..0x7f).contains(b))
        && super::attachments::clean_name(name).as_bytes() == name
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
    let to = once_each(to, &[]);
    let cc = draft
        .cc
        .iter()
        .filter(|a| !a.trim().is_empty())
        .map(|a| wire_address(a))
        .collect::<Result<Vec<_>, _>>()?;
    let cc = once_each(cc, &to);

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
    if !draft
        .attachments
        .iter()
        .all(|a| attachment_name_ok(&a.name))
    {
        return Err(ComposeError::AttachmentName);
    }
    if draft
        .attachments
        .iter()
        .map(|a| a.data.len())
        .sum::<usize>()
        > MAX_FILES_BYTES
    {
        return Err(ComposeError::FilesTooLarge);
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
    let msg = Message {
        mid,
        headers: headers.into_iter().collect(),
        body: body.into_bytes(),
        attachments: draft.attachments.clone(),
    };
    // The size the server would see. A message that cannot be assembled at all is refused by the
    // outbox, as before; every field that could stop it here has been checked above.
    if let Ok(wire) = super::message::assemble_b2(&msg) {
        check_size(wire.len(), MEASURED_SERVER_LIMIT)?;
    }
    Ok(msg)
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
            attachments: Vec::new(),
        }
    }

    fn file(name: &str, data: &[u8]) -> Attachment {
        Attachment {
            name: name.as_bytes().to_vec(),
            data: data.to_vec(),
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
    fn an_address_given_twice_is_one_recipient() {
        let mut d = draft();
        d.to = [
            "w1aw",
            "Bob@example.org",
            "W1AW@winlink.org",
            "SMTP:bob@example.org",
        ]
        .map(String::from)
        .to_vec();
        d.cc = ["K1ABC", "w1aw", "k1abc"].map(String::from).to_vec();
        let msg = build(&d, b"ABCDEF123456".to_vec(), 1).unwrap();
        assert_eq!(values(&msg, b"To"), ["W1AW", "SMTP:Bob@example.org"]);
        assert_eq!(
            values(&msg, b"Cc"),
            ["K1ABC"],
            "and one in To needs no copy"
        );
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
        let cases: [(Draft, ComposeError); 9] = [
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
            (
                Draft {
                    attachments: vec![file("../x.txt", b"x")],
                    ..draft()
                },
                ComposeError::AttachmentName,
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

    #[test]
    fn attachments_go_with_the_message_byte_for_byte() {
        let all: Vec<u8> = (0..=255u8).collect();
        let d = Draft {
            attachments: vec![file("photo 1.jpg", &all), file("notes.txt", b"\r\n")],
            ..draft()
        };
        let msg = build(&d, b"ABCDEF123456".to_vec(), 0).unwrap();
        assert_eq!(msg.attachments, d.attachments);
        let wire = assemble_b2(&msg).unwrap();
        assert_eq!(parse_b2(&wire).unwrap().attachments, d.attachments);
    }

    #[test]
    fn an_attachment_name_that_would_change_on_saving_is_refused() {
        for name in [
            "",
            "../x.txt",
            "a/b.txt",
            "a\\b.txt",
            "CON",
            "nul.txt",
            "CONIN$",
            "x\n.txt",
            "caf\u{e9}.jpg",
            "trailing.",
            ".hidden",
        ] {
            let d = Draft {
                attachments: vec![file(name, b"x")],
                ..draft()
            };
            assert_eq!(
                build(&d, b"M".to_vec(), 0),
                Err(ComposeError::AttachmentName),
                "{name:?}"
            );
        }
        let d = Draft {
            attachments: vec![file("ICS 213 (1).xml", b"x")],
            ..draft()
        };
        assert!(build(&d, b"M".to_vec(), 0).is_ok());
    }

    #[test]
    fn files_over_the_ceiling_together_are_refused_and_at_it_they_fit_what_nexus_accepts() {
        let with = |len: usize| Draft {
            attachments: vec![
                file("a.bin", &vec![7u8; MAX_FILES_BYTES / 2]),
                file("b.bin", &vec![7u8; len - MAX_FILES_BYTES / 2]),
            ],
            ..draft()
        };
        let msg = build(&with(MAX_FILES_BYTES), b"M".to_vec(), 0).unwrap();
        let wire = assemble_b2(&msg).unwrap().len();
        assert!(wire < crate::winlink::b2f::MAX_PROPOSAL_U_SIZE as usize);
        assert_eq!(
            build(&with(MAX_FILES_BYTES + 1), b"M".to_vec(), 0),
            Err(ComposeError::FilesTooLarge)
        );
    }

    #[test]
    fn over_a_measured_limit_is_refused_and_an_unmeasured_one_refuses_nothing() {
        assert_eq!(check_size(1_000, Some(999)), Err(ComposeError::TooLarge));
        assert_eq!(check_size(999, Some(999)), Ok(()));
        assert_eq!(check_size(10_000_000, None), Ok(()));
        // Until a capture measures it, a message well over the reported figure still queues.
        assert_eq!(MEASURED_SERVER_LIMIT, None);
        let d = Draft {
            attachments: vec![file("big.bin", &vec![7u8; REPORTED_SERVER_LIMIT * 2])],
            ..draft()
        };
        assert!(build(&d, b"M".to_vec(), 0).is_ok());
    }
}
