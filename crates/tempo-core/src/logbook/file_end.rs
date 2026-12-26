//! The end of a `log.adi`, looked at before an append.
//!
//! An append a power cut, a full disk or a dropped share cut off leaves half a record at the end of
//! the file. A record appended after it is lost: the half has no `<EOR>`, and its last value takes
//! the bytes its stated length still lacks out of the new record. So the lane looks at the end first
//! ([`super::logfile`]), and closes what is open there.
//!
//! **Why the file is not written again from the log in memory instead.** Nothing readable in it may
//! be lost that the log does not hold, and the half may be another computer's contact, or this one's
//! from before a restart: a rewrite would remove it. Closing it only adds bytes.
//!
//! - The half of a record about to be written ([`FileEnd::begun`]) gets the rest of its bytes: the
//!   contact is in the file whole, and once.
//! - Any other half is closed ([`FileEnd::cut`]). One that says call, band, mode and date is a
//!   contact, less the field it was cut in; the lane has it read so unless the log knows it already.
//!   One that does not is closed with an empty `CALL`, which no reader of ours takes for a contact.
//! - A header cut off is ended, so that the records after it are not read as part of it.
//!
//! Only the end is read, not the log: [`WINDOW`] bytes, more only when no record ends in them. The
//! reading starts after the first `<EOR>` in them, and walks the fields as every reader does
//! ([`import::scan`]). Text without a field after the last record is left as it is.

use super::{adif_header, import, parse_adif, QsoRecord};
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

/// How much of the end is read: room for many records.
const WINDOW: u64 = 64 * 1024;
/// The longest value that is filled up. A longer one was never cut off: its length is wrong.
const MOST_MISSING: usize = 1024 * 1024;

/// The end of the file: its last whole record, and what comes after it.
pub(super) struct FileEnd {
    raw: Vec<u8>,
    /// As every reader decodes it, for the lengths are counted in that.
    text: String,
    /// Where the last whole record begins, and where it ends.
    last: usize,
    open: usize,
    /// The last field after it, if any.
    field: Option<String>,
    /// How many bytes that field's value lacks.
    lacks: usize,
    /// What there is of a tag that was not ended, after its `<`.
    tag: Option<String>,
    /// The file's header was not ended: nothing but it is there.
    header: bool,
}

/// What ends an unfinished record or header.
#[derive(Debug)]
pub(super) struct Cut {
    /// Ends it as the contact it is, when it can be read as one.
    pub(super) contact: Option<(QsoRecord, Vec<u8>)>,
    /// Ends it as no contact.
    pub(super) close: Vec<u8>,
}

impl FileEnd {
    pub(super) fn read(path: &Path) -> std::io::Result<FileEnd> {
        let mut file = std::fs::File::open(path)?;
        let len = file.metadata()?.len();
        let mut window = WINDOW;
        loop {
            let from = len.saturating_sub(window);
            file.seek(SeekFrom::Start(from))?;
            let mut raw = Vec::new();
            file.by_ref().take(len - from).read_to_end(&mut raw)?;
            let first = raw
                .windows(5)
                .position(|tag| tag.eq_ignore_ascii_case(b"<EOR>"));
            match first {
                _ if from == 0 => return Ok(FileEnd::of(raw, true)),
                Some(at) => return Ok(FileEnd::of(raw.split_off(at + 5), false)),
                None => window *= 2,
            }
        }
    }

    /// `raw` is the `whole` file, or its end from after a record.
    fn of(raw: Vec<u8>, whole: bool) -> FileEnd {
        let text = String::from_utf8_lossy(&raw).into_owned();
        let headed = import::header_end(text.as_bytes()).filter(|_| whole);
        let from = headed.unwrap_or(0);
        let body = &text[from..];
        let (mut last, mut open, mut at) = (0, 0, 0);
        let (mut field, mut call) = (None, false);
        import::scan(body, |name, _, to| {
            at = to;
            match name {
                None => {
                    (last, open) = (open, to);
                    field = None;
                }
                Some(name) => {
                    call |= name == "CALL";
                    field = Some(name);
                }
            }
        });
        // The walk stops at a tag that is not ended, and tells of none.
        let tag = body.as_bytes().get(at..).and_then(|rest| {
            let i = rest.iter().position(|&b| b == b'<')?;
            Some(body[at + i + 1..].to_string())
        });
        let begins = text.trim_start_matches('\u{feff}').trim_start();
        let header = whole
            && headed.is_none()
            && !begins.starts_with('<')
            && !call
            && open == 0
            && (field.is_some() || tag.is_some());
        FileEnd {
            last: from + last,
            open: from + open,
            field,
            lacks: at.saturating_sub(body.len()),
            tag,
            header,
            raw,
            text,
        }
    }

    /// The rest of this log's own header, when the file is a part of it and nothing else.
    pub(super) fn rest_of_header(&self) -> Option<Vec<u8>> {
        let header = adif_header().into_bytes();
        let part = self.raw.len() < header.len() && header.starts_with(&self.raw);
        part.then(|| header[self.raw.len()..].to_vec())
    }

    /// How many bytes of the record `text` the file ends on, begun after its last whole record or
    /// being that one. None when it does not end on `text`.
    pub(super) fn begun(&self, text: &[u8]) -> Option<usize> {
        let open = self.text[self.open..].trim_start();
        let last = self.text[self.last..self.open].trim();
        (1..=text.len()).rev().find(|&n| {
            self.raw.ends_with(&text[..n]) && {
                let part = String::from_utf8_lossy(&text[..n]);
                part == open || open.is_empty() && part.trim_end() == last
            }
        })
    }

    /// What ends the record or header the file ends inside of; none when it ends on a whole one. An
    /// error when a value lacks more than could have been cut off.
    pub(super) fn cut(&self) -> Result<Option<Cut>, String> {
        let mut close = String::new();
        let (mut field, mut lacks) = (self.field.clone(), self.lacks);
        if let Some(tag) = &self.tag {
            // Its length may be cut off too: with a letter after it, it is none.
            close.push_str("x>");
            let mut parts = tag.splitn(3, ':');
            field = parts.next().map(str::to_ascii_uppercase);
            let length = parts.next().filter(|_| parts.next().is_some());
            lacks = length.and_then(|l| l.trim().parse().ok()).unwrap_or(0);
        }
        let Some(field) = field else {
            return Ok(None);
        };
        if lacks > MOST_MISSING {
            return Err(format!(
                "its last record has a {field} that lacks {lacks} characters"
            ));
        }
        if lacks > 0 {
            close.push_str(&" ".repeat(lacks));
            // Half a value is wrong, but for the operator's own words.
            if !matches!(field.as_str(), "NOTES" | "COMMENT") {
                close.push_str(&format!("<{field}:0>"));
            }
        }
        if self.header {
            return Ok(Some(Cut {
                contact: None,
                close: format!("{close}\n<EOH>\n").into_bytes(),
            }));
        }
        // All there but the end of its `<EOR>`.
        let ending = self
            .tag
            .as_ref()
            .filter(|t| t.len() >= 2 && "EOR".starts_with(&t.to_ascii_uppercase()))
            .map(|t| format!("{}>\n", &"EOR"[t.len()..]));
        let ended = ending.unwrap_or_else(|| format!("{close}<EOR>\n"));
        let contact = parse_adif(&format!("<EOH>{}{ended}", &self.text[self.open..]))
            .pop()
            .filter(is_told)
            .map(|contact| (contact, ended.into_bytes()));
        Ok(Some(Cut {
            contact,
            close: format!("{close}<CALL:0><EOR>\n").into_bytes(),
        }))
    }
}

/// Whether a record says what a contact is: its call (the reader refuses one without), band, mode and
/// date. One with no date is read as of 1970-01-01, and one with no time as at an unknown time.
fn is_told(r: &QsoRecord) -> bool {
    let band = !r.band.trim().is_empty() || r.freq_mhz > 0.0;
    band && !r.mode.trim().is_empty() && r.when_unix >= 86_400
}

/// Whether `r`, a contact of the log, is the one the unfinished record `half` was of.
pub(super) fn is_of(half: &QsoRecord, r: &QsoRecord) -> bool {
    let when = if half.time_known {
        half.when_unix == r.when_unix
    } else {
        half.when_unix / 86_400 == r.when_unix / 86_400
    };
    half.id.is_some() && half.id == r.id
        || when
            && half.call.eq_ignore_ascii_case(&r.call)
            && half.band.eq_ignore_ascii_case(&r.band)
}
