//! The Open Spotting Network trial's outbox: the records waiting to be sent, and the uploader's
//! decisions.
//!
//! `osn-outbox.jsonl` in Nexus's data folder holds one record per line, exactly as the shared
//! rules library serialised it ([`crate::osn::Osn::tick`] keeps them). **The file is what the
//! operator is shown and what is posted, byte for byte**: a batch's body is the lines themselves
//! joined into `{"records":[...]}` ([`body`]), never a re-encoding of them, so the view of the
//! file in Settings cannot differ from what leaves the machine.
//!
//! - At most [`MAX_LINES`] lines: a new record that would exceed it drops the oldest.
//! - Before each upload, lines whose `t` is more than [`MAX_AGE_S`] old are dropped (the server
//!   refuses anything older than seven days).
//! - Uploads send the oldest [`BATCH`] lines, no more often than every five minutes, only while
//!   taking part and only when there is something to send ([`upload_pass`]).
//! - What a reply means is the table in [`Outbox::finish`]. A batch is removed only if the file
//!   still STARTS with it ([`Outbox`]'s settle), so a record written meanwhile, or the operator
//!   deleting the outbox meanwhile, is never mistaken for the batch.
//! - The count: the running total of COUNTED records the server accepted lives in
//!   [`COUNT_NAME`] beside the outbox, not in settings, so resetting settings does not reset it.
//!   It is for the Settings section to show, and only that: there is no cap, so it never stops a
//!   record being written or sent (the owner's ruling).
//!
//! Every write goes through one lock and replaces the file whole (written beside it, then
//! renamed), so the record writer and the uploader, which run on different threads, never
//! interleave. Nothing here runs on the engine or UI thread, and no lock is held across a request.

use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use crate::osn::{lock, Osn, Poster, Reply, Sent};

/// The outbox, in the data folder.
pub const FILE_NAME: &str = "osn-outbox.jsonl";
/// The count, beside it: counted records the server has accepted, as a number.
pub const COUNT_NAME: &str = "osn-sent-counted";
/// The most lines the outbox holds.
pub const MAX_LINES: usize = 500;
/// A line older than this is dropped before an upload.
pub const MAX_AGE_S: u64 = 6 * 86_400;
/// The most records one upload sends.
pub const BATCH: usize = 50;

/// The request body for a batch: the lines themselves, joined, not re-encoded.
pub fn body(batch: &[String]) -> String {
    format!("{{\"records\":[{}]}}", batch.join(","))
}

/// Whether an outbox line is a record the count counts: one the library's
/// `Record::counts` counts (every band change; a call unless it answered the operator's CQ) that
/// carries a score. Read back from the line, which is all the uploader has; held to
/// `Record::counts` by `the_count_read_from_a_line_is_the_librarys`.
pub fn line_counts(line: &str) -> bool {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(line) else {
        return false;
    };
    let counts = v["kind"] == "qsy" || (v["kind"] == "call" && v["init"] != "cq");
    counts && v["p"].is_number()
}

/// The outbox and its count, in one folder.
pub struct Outbox {
    file: PathBuf,
    count_file: PathBuf,
    guard: Mutex<()>,
}

impl Outbox {
    pub fn new(dir: &Path) -> Self {
        Self {
            file: dir.join(FILE_NAME),
            count_file: dir.join(COUNT_NAME),
            guard: Mutex::new(()),
        }
    }

    fn hold(&self) -> std::sync::MutexGuard<'_, ()> {
        self.guard.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// The outbox exactly as it is on disk: what the operator is shown.
    pub fn contents(&self) -> String {
        std::fs::read_to_string(&self.file).unwrap_or_default()
    }

    /// Counted records the server has accepted so far.
    pub fn counted_sent(&self) -> u32 {
        std::fs::read_to_string(&self.count_file)
            .ok()
            .and_then(|s| s.trim().parse().ok())
            .unwrap_or(0)
    }

    /// Adds records, one line each, dropping the oldest past [`MAX_LINES`].
    pub fn append(&self, lines: &[String]) -> io::Result<()> {
        if lines.is_empty() {
            return Ok(());
        }
        let _held = self.hold();
        let text = self.contents();
        let mut all: Vec<&str> = text.lines().collect();
        all.extend(lines.iter().map(String::as_str));
        let from = all.len().saturating_sub(MAX_LINES);
        self.write(&all[from..])
    }

    /// "Delete unsent records": removes the outbox.
    pub fn clear(&self) -> io::Result<()> {
        let _held = self.hold();
        self.remove()
    }

    /// Drops lines whose `t` is more than [`MAX_AGE_S`] before `now`.
    pub fn prune(&self, now: u64) -> io::Result<()> {
        let _held = self.hold();
        let text = self.contents();
        let young = |l: &&str| {
            serde_json::from_str::<serde_json::Value>(l)
                .ok()
                .and_then(|v| v["t"].as_u64())
                .is_none_or(|t| t.saturating_add(MAX_AGE_S) >= now)
        };
        let kept: Vec<&str> = text.lines().filter(young).collect();
        if kept.len() == text.lines().count() {
            return Ok(());
        }
        self.write(&kept)
    }

    /// The next lines to send, oldest first.
    pub fn batch(&self) -> Vec<String> {
        self.contents()
            .lines()
            .take(BATCH)
            .map(str::to_string)
            .collect()
    }

    /// What the server's answer to `batch` means:
    ///
    /// | Reply | Do |
    /// | --- | --- |
    /// | 200 `{"accepted":n,"refused":[{"i":..}]}` | remove the batch; add the counted records not refused to the count |
    /// | 400, 413, 422 | the batch itself is malformed and sending it again changes nothing: remove it |
    /// | 429 | an hourly limit: keep it and try at the next upload |
    /// | 404, 5xx, anything else | the server's problem: keep it |
    /// | no reply | keep it |
    ///
    /// A repeat is harmless (the server stores an identical record once), so a batch whose reply
    /// was lost needs nothing special.
    pub fn finish(&self, batch: &[String], result: Result<Reply, String>) -> io::Result<Sent> {
        match result {
            Ok(r) if r.status == 200 => {
                let refused: Vec<usize> = serde_json::from_str::<serde_json::Value>(&r.body)
                    .ok()
                    .and_then(|v| {
                        v["refused"].as_array().map(|a| {
                            a.iter()
                                .filter_map(|x| x["i"].as_u64())
                                .map(|i| i as usize)
                                .collect()
                        })
                    })
                    .unwrap_or_default();
                let _held = self.hold();
                let counted = batch
                    .iter()
                    .enumerate()
                    .filter(|(i, l)| !refused.contains(i) && line_counts(l))
                    .count() as u32;
                if counted > 0 {
                    let total = self.counted_sent() + counted;
                    std::fs::write(&self.count_file, total.to_string())?;
                }
                self.settle(batch)?;
                let refused = refused.iter().filter(|i| **i < batch.len()).count();
                Ok(Sent::Accepted {
                    accepted: batch.len() - refused,
                    of: batch.len(),
                })
            }
            Ok(r) if matches!(r.status, 400 | 413 | 422) => {
                let _held = self.hold();
                self.settle(batch)?;
                Ok(Sent::Malformed {
                    records: batch.len(),
                    status: r.status,
                })
            }
            Ok(r) => Ok(Sent::Kept { status: r.status }),
            Err(_) => Ok(Sent::Unreachable),
        }
    }

    /// Removes `batch` from the front of the outbox, only if the file still starts with it.
    /// Called with the lock held.
    fn settle(&self, batch: &[String]) -> io::Result<()> {
        let text = self.contents();
        let lines: Vec<&str> = text.lines().collect();
        if lines.len() < batch.len() || !lines.iter().zip(batch).all(|(a, b)| a == b) {
            return Ok(());
        }
        self.write(&lines[batch.len()..])
    }

    /// Replaces the outbox with `lines` (none: removes it). Called with the lock held.
    fn write(&self, lines: &[&str]) -> io::Result<()> {
        if lines.is_empty() {
            return self.remove();
        }
        if let Some(dir) = self.file.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let mut text = lines.join("\n");
        text.push('\n');
        let next = self.file.with_extension("jsonl.next");
        std::fs::write(&next, text)?;
        std::fs::rename(&next, &self.file)
    }

    fn remove(&self) -> io::Result<()> {
        match std::fs::remove_file(&self.file) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        }
    }
}

/// Time passing: the records [`Osn::tick`] keeps go into the outbox. A write that fails is said on
/// the status line; the records are not kept anywhere else.
pub fn tick_pass(osn: &Mutex<Osn>, outbox: &Outbox, now: u64) {
    let lines = lock(osn).tick(now);
    if let Err(e) = outbox.append(&lines) {
        lock(osn).outbox_failed(&e.to_string());
    }
}

/// One pass of the uploader: when an upload is due and the outbox holds something, drop what is
/// too old, post the oldest batch with no lock held, and settle it by the reply.
pub fn upload_pass(
    osn: &Mutex<Osn>,
    outbox: &Outbox,
    poster: &dyn Poster,
    server: &str,
    now: impl Fn() -> u64,
) {
    if outbox.contents().is_empty() || !lock(osn).begin_upload(now()) {
        return;
    }
    let mut sent = Sent::Nothing;
    let pruned = outbox.prune(now());
    let batch = outbox.batch();
    if pruned.is_ok() && !batch.is_empty() {
        let result = poster.post_json(&format!("{server}/v0/outcome"), &body(&batch));
        sent = match outbox.finish(&batch, result) {
            Ok(sent) => sent,
            Err(e) => {
                lock(osn).outbox_failed(&e.to_string());
                Sent::Nothing
            }
        };
    }
    lock(osn).upload_done(now(), &sent);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::osn::tests::{ctx, ok, osn, Mock, REPLY};

    fn dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("nexus-osn-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn line(t: u64, dx: &str) -> String {
        format!(
            r#"{{"kind":"call","v":1,"call":"W9XYZ","app":"nexus/1","t":{t},"band":"20m","mode":"FT8","me":"EN52","dx":"{dx}","snr":null,"snrAge":null,"ntx":2,"init":"me","p":0.5,"shown":false,"ok":false,"logged":false}}"#
        )
    }

    fn status(status: u16, body: &str) -> Result<Reply, String> {
        Ok(Reply {
            status,
            body: body.to_string(),
        })
    }

    #[test]
    fn the_posted_bytes_are_the_outbox_bytes() {
        let o = Outbox::new(&dir("bytes"));
        let lines: Vec<String> = (0..3).map(|i| line(1000 + i, "K1ABC")).collect();
        o.append(&lines).unwrap();
        let text = o.contents();
        let m = Mutex::new(osn(true, false));
        let mock = Mock::answering(vec![ok(r#"{"accepted":3,"refused":[]}"#)]);
        upload_pass(&m, &o, &mock, "http://mock", || 2000);
        let asked = mock.asked.borrow();
        assert_eq!(asked[0].0, "http://mock/v0/outcome");
        let joined: Vec<&str> = text.lines().collect();
        assert_eq!(
            asked[0].1,
            format!("{{\"records\":[{}]}}", joined.join(","))
        );
        assert!(
            asked[0].1.contains(text.lines().next().unwrap()),
            "byte for byte"
        );
        assert_eq!(o.contents(), "", "accepted: removed");
    }

    #[test]
    fn at_most_500_lines_dropping_the_oldest() {
        let o = Outbox::new(&dir("cap"));
        let lines: Vec<String> = (0..510).map(|i| line(i, "K1ABC")).collect();
        o.append(&lines[..499]).unwrap();
        o.append(&lines[499..]).unwrap();
        let text = o.contents();
        assert_eq!(text.lines().count(), MAX_LINES);
        assert_eq!(text.lines().next(), Some(lines[10].as_str()));
        assert_eq!(text.lines().last(), Some(lines[509].as_str()));
    }

    #[test]
    fn lines_older_than_six_days_are_dropped_before_an_upload() {
        let o = Outbox::new(&dir("age"));
        let now = 10 * 86_400;
        o.append(&[
            line(now - MAX_AGE_S - 1, "OLD1A"),
            line(now - MAX_AGE_S, "EDGE1A"),
        ])
        .unwrap();
        let m = Mutex::new(osn(true, false));
        let mock = Mock::answering(vec![status(503, "")]);
        upload_pass(&m, &o, &mock, "http://mock", || now);
        assert!(!o.contents().contains("OLD1A") && o.contents().contains("EDGE1A"));
        assert!(!mock.asked.borrow()[0].1.contains("OLD1A"), "never posted");
    }

    #[test]
    fn the_oldest_fifty_go_in_one_request_every_five_minutes() {
        let o = Outbox::new(&dir("batch"));
        let lines: Vec<String> = (0..120).map(|i| line(1000 + i, "K1ABC")).collect();
        o.append(&lines).unwrap();
        let m = Mutex::new(osn(true, false));
        let mock = Mock::answering(vec![ok("{}"), ok("{}"), ok("{}")]);
        for now in 2000..2000 + 2 * UPLOAD_EVERY {
            upload_pass(&m, &o, &mock, "http://mock", || now);
        }
        let asked = mock.asked.borrow();
        assert_eq!(asked.len(), 2, "one at once, then five minutes later");
        assert_eq!(asked[0].1, body(&lines[..50]));
        assert_eq!(asked[1].1, body(&lines[50..100]));
        assert_eq!(o.contents().lines().count(), 20);
    }
    const UPLOAD_EVERY: u64 = crate::osn::UPLOAD_EVERY_S;

    #[test]
    fn every_row_of_the_reply_table() {
        for (reply, removed, sent) in [
            (
                ok(r#"{"accepted":2,"refused":[]}"#),
                true,
                Sent::Accepted { accepted: 2, of: 2 },
            ),
            (
                status(400, ""),
                true,
                Sent::Malformed {
                    records: 2,
                    status: 400,
                },
            ),
            (
                status(413, ""),
                true,
                Sent::Malformed {
                    records: 2,
                    status: 413,
                },
            ),
            (
                status(422, ""),
                true,
                Sent::Malformed {
                    records: 2,
                    status: 422,
                },
            ),
            (status(429, ""), false, Sent::Kept { status: 429 }),
            (status(404, ""), false, Sent::Kept { status: 404 }),
            (status(500, ""), false, Sent::Kept { status: 500 }),
            (status(503, ""), false, Sent::Kept { status: 503 }),
            (status(204, ""), false, Sent::Kept { status: 204 }),
            (Err("timed out".to_string()), false, Sent::Unreachable),
        ] {
            let o = Outbox::new(&dir("table"));
            let lines = vec![line(1000, "K1ABC"), line(1001, "JA1XYZ")];
            o.append(&lines).unwrap();
            let got = o.finish(&lines, reply.clone()).unwrap();
            assert_eq!(got, sent, "{reply:?}");
            assert_eq!(o.contents().is_empty(), removed, "{reply:?}");
        }
    }

    #[test]
    fn the_count_adds_the_counted_records_not_refused() {
        let o = Outbox::new(&dir("allow"));
        let cq = line(1002, "G4AAA").replace(r#""init":"me""#, r#""init":"cq""#);
        let null_p = line(1003, "VK2ABC").replace(r#""p":0.5"#, r#""p":null"#);
        let lines = vec![
            line(1000, "K1ABC"),
            line(1001, "JA1XYZ"),
            cq,
            null_p,
            line(1004, "DL1AAA"),
        ];
        o.append(&lines).unwrap();
        let sent = o
            .finish(
                &lines,
                ok(r#"{"accepted":4,"refused":[{"i":1,"why":"too old"}]}"#),
            )
            .unwrap();
        assert_eq!(sent, Sent::Accepted { accepted: 4, of: 5 });
        assert_eq!(
            o.counted_sent(),
            2,
            "K1ABC and DL1AAA: not the refused, the CQ, the null"
        );
        o.append(&[line(2000, "K1ABC")]).unwrap();
        o.finish(&o.batch(), ok("{}")).unwrap();
        assert_eq!(o.counted_sent(), 3, "a running total");
        assert_eq!(std::fs::read_to_string(o.count_file.clone()).unwrap(), "3");
    }

    #[test]
    fn a_batch_is_removed_only_if_the_file_still_starts_with_it() {
        let o = Outbox::new(&dir("safe"));
        let first = vec![line(1000, "K1ABC")];
        o.append(&first).unwrap();
        let batch = o.batch();
        o.append(&[line(1001, "JA1XYZ")]).unwrap(); // written while the request was out
        o.finish(&batch, ok("{}")).unwrap();
        assert_eq!(
            o.contents(),
            format!("{}\n", line(1001, "JA1XYZ")),
            "the newer line stays"
        );
        // Deleted and refilled while the request was out: the new line is not the batch.
        let batch = o.batch();
        o.clear().unwrap();
        o.append(&[line(1002, "DL1AAA")]).unwrap();
        o.finish(&batch, ok("{}")).unwrap();
        assert_eq!(o.contents(), format!("{}\n", line(1002, "DL1AAA")));
    }

    #[test]
    fn nothing_is_sent_without_taking_part_or_with_an_empty_outbox() {
        let o = Outbox::new(&dir("idle"));
        let m = Mutex::new(osn(true, false));
        let mock = Mock::default();
        upload_pass(&m, &o, &mock, "http://mock", || 2000);
        o.append(&[line(1000, "K1ABC")]).unwrap();
        lock(&m).configure(ctx(false, true));
        upload_pass(&m, &o, &mock, "http://mock", || 2000);
        assert!(mock.asked.borrow().is_empty());
        lock(&m).configure(ctx(true, false));
        upload_pass(&m, &o, &mock, "http://mock", || 2000);
        assert_eq!(mock.asked.borrow().len(), 1, "CONTROL");
    }

    #[test]
    fn the_count_read_from_a_line_is_the_librarys() {
        use crate::osn_outcome::{Outcomes, Score};
        let mut out = Outcomes::new("W9XYZ", "EN52", "nexus/t");
        let some = |_: &str| {
            Some(Score {
                p: 0.4,
                shown: false,
            })
        };
        // Me, tail, and CQ-answered calls, with and without a score.
        out.on_keyed(1000, "K1ABC W9XYZ EN52", "20m", "FT8", some);
        out.on_keyed(1030, "K1ABC W9XYZ R-1", "20m", "FT8", some);
        out.on_decoded(1000, "W9XYZ JA1XYZ PM95", -5, "20m", "FT8");
        out.on_keyed(1015, "JA1XYZ W9XYZ -05", "20m", "FT8", |_| None);
        out.on_keyed(1045, "JA1XYZ W9XYZ -05", "20m", "FT8", |_| None);
        out.on_keyed(1100, "CQ W9XYZ EN52", "20m", "FT8", |_| None);
        out.on_decoded(1110, "W9XYZ DL1AAA JO62", -5, "20m", "FT8");
        out.on_keyed(1120, "DL1AAA W9XYZ -05", "20m", "FT8", some);
        out.on_keyed(1150, "DL1AAA W9XYZ -05", "20m", "FT8", some);
        let records = out.tick(9000);
        assert_eq!(records.len(), 3);
        for r in &records {
            let p = match r {
                crate::osn_outcome::Record::Call(c) => c.p,
                crate::osn_outcome::Record::Qsy(q) => q.p,
            };
            let line = serde_json::to_string(r).unwrap();
            assert_eq!(line_counts(&line), r.counts() && p.is_some(), "{line}");
        }
        assert!(records
            .iter()
            .any(|r| line_counts(&serde_json::to_string(r).unwrap())));
        assert!(
            records.iter().any(|r| !r.counts()),
            "a CQ answer is among them"
        );
    }

    // ---- step 6: offline ----

    #[test]
    fn offline_no_record_is_written_and_held_scores_go_at_ttl() {
        let d = dir("offline");
        let o = Outbox::new(&d);
        let m = Mutex::new(osn(true, true));
        let mock = Mock::default(); // every request: no reply
                                    // An earlier good reply, then the network goes.
        let good = Mock::answering(vec![ok(REPLY)]);
        lock(&m).on_decoded(1000, "CQ K1ABC FN42", -5, "20m", "FT8");
        crate::osn::score_pass(&m, &good, "http://mock", || 1000);
        assert_eq!(lock(&m).shown_scores(1000).len(), 1);
        let mut now = 1000;
        while now < 1000 + 3600 {
            now += 1;
            lock(&m).on_decoded(now, "CQ K1ABC FN42", -5, "20m", "FT8");
            if now == 1300 {
                lock(&m).on_keyed(now, "K1ABC W9XYZ EN52", "20m", "FT8");
            }
            if now == 1330 {
                lock(&m).on_keyed(now, "K1ABC W9XYZ R-05", "20m", "FT8");
            }
            crate::osn::score_pass(&m, &mock, "http://mock", || now);
            if now % 5 == 0 {
                tick_pass(&m, &o, now);
            }
            upload_pass(&m, &o, &mock, "http://mock", || now);
        }
        assert!(lock(&m).shown_scores(1120).is_empty(), "gone at the ttl");
        assert!(
            o.contents().is_empty(),
            "the call had no fresh reply: no record"
        );
        assert!(!d.join(FILE_NAME).exists());
        let asked = mock.asked.borrow().len();
        assert!(
            asked <= 9,
            "backing off, not a retry storm: {asked} requests in an hour"
        );
        let mut m = lock(&m);
        assert!(m.status_line().starts_with(
            "Could not reach the server. Calls made now make no record; trying again in"
        ));
        assert!(m.take_log_line().is_some());
        assert_eq!(m.take_log_line(), None, "one log line for the whole outage");
    }
}
