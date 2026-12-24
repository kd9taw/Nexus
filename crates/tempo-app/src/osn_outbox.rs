//! The Open Spotting Network trial's outbox: the records waiting to be sent, and the uploader's
//! decisions.
//!
//! `osn-calls.jsonl`, in the folder the shell gives it (each radio window's own settings folder),
//! holds one record per line, exactly as the shared rules library serialised it
//! ([`crate::osn::Osn::tick`] keeps them). **The file is what the operator is shown and what is
//! posted, byte for byte**: a batch's body is the lines themselves
//! joined into `{"records":[...]}` ([`body`]), never a re-encoding of them, so the view of the
//! file in Settings cannot differ from what leaves the machine.
//!
//! - At most [`MAX_LINES`] lines: a new record that would exceed it drops the oldest.
//! - Before each upload, lines whose `t` is more than [`MAX_AGE_S`] old are dropped (the server
//!   refuses anything older than seven days), and so is a line that is not JSON, and a record
//!   whose `call` the network does not take ([`is_amateur_call`]): nothing is ever sent under such
//!   a callsign ([`Outbox::prune`]).
//! - Band-change records (`"kind":"qsy"`), which Nexus wrote up to 1.26.1 and no longer does, are
//!   never sent: any still waiting are dropped at launch ([`Outbox::drop_band_changes`]) and again
//!   before each upload.
//! - Uploads send the oldest [`BATCH`] lines, no more often than every five minutes, only while
//!   taking part and only when there is something to send ([`upload_pass`]).
//! - What a reply means is the table in [`Outbox::finish`]. A batch is removed only if the file
//!   still STARTS with it ([`Outbox`]'s settle), so a record written meanwhile, or the operator
//!   deleting the outbox meanwhile, is never mistaken for the batch.
//! - The count: the running total of every record the server accepted (the owner's ruling: scored
//!   or not, a CQ answer or not, unlike the reference client, which counts only some) lives in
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

use crate::osn::{ask_post, call_refusals, is_amateur_call, lock, Osn, Poster, Reply, Sent};

/// The outbox. Up to 1.26.2 it was `osn-outbox.jsonl` in the data folder every radio window
/// shares; the shell settles that file at start.
pub const FILE_NAME: &str = "osn-calls.jsonl";
/// The count, beside it: the records the server has accepted from this window, as a number. Up to
/// 1.26.2 it was `osn-sent-counted`, the whole station's, in the shared data folder; the shell
/// carries that one over only to a window it belongs to.
pub const COUNT_NAME: &str = "osn-calls-sent";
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

/// Whether `record` is of a band change, the kind Nexus no longer writes or sends.
fn is_band_change(record: &serde_json::Value) -> bool {
    record["kind"] == "qsy"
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

    /// Records the server has accepted so far.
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

    /// Drops lines whose `t` is more than [`MAX_AGE_S`] before `now`, and lines that are not
    /// JSON at all (only a damaged file holds one). The server judges each record of a batch on
    /// its own and names one it refuses in a 200 reply, but a line that is not JSON makes the
    /// whole body unreadable, and its 400 would cost every good record posted with it.
    ///
    /// Also drops a record whose `call` fails [`is_amateur_call`] (kept from before the rule, or
    /// from under a callsign since corrected): nothing is sent under such a callsign, so it is
    /// settled here, unsent and uncounted. A record with no `call` to read is left to the server.
    /// A band-change record goes the same way ([`is_band_change`]).
    pub fn prune(&self, now: u64) -> io::Result<()> {
        self.retain(|l| {
            serde_json::from_str::<serde_json::Value>(l).is_ok_and(|v| {
                v["t"]
                    .as_u64()
                    .is_none_or(|t| t.saturating_add(MAX_AGE_S) >= now)
                    && v["call"].as_str().is_none_or(is_amateur_call)
                    && !is_band_change(&v)
            })
        })
    }

    /// Drops the band-change records an earlier version left waiting, and no other line: at launch,
    /// so the outbox the operator is shown holds only what will be sent, with the trial off too.
    pub fn drop_band_changes(&self) -> io::Result<()> {
        self.retain(|l| !serde_json::from_str(l).is_ok_and(|v| is_band_change(&v)))
    }

    /// Keeps the lines `keep` says, each as it stands; the file is rewritten only if one goes.
    fn retain(&self, keep: impl Fn(&str) -> bool) -> io::Result<()> {
        let _held = self.hold();
        let text = self.contents();
        let kept: Vec<&str> = text.lines().filter(|l| keep(l)).collect();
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
    /// | 200 `{"accepted":n,"refused":[{"i":..}]}` | remove the whole batch, the refused records too (sending them again gets the same answer); add the records not refused to the count |
    /// | 400, 413 | the batch itself is malformed and sending it again changes nothing: remove it |
    /// | 429 | an hourly limit reached part-way: keep only the records refused with a `limit:` reason (the whole batch if the body cannot be read), and send nothing before its `Retry-After` |
    /// | any other status (404, 422, 5xx) | keep it, and try at the next upload |
    /// | no reply | keep it |
    ///
    /// The server stores a repeated record once but counts it against the hour's allowance, so a
    /// batch it answered is never sent again; only one with no reply, or a 429's records over the
    /// limit, are.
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
                // An index named twice, or one outside the batch, refuses nothing more.
                let accepted = (0..batch.len()).filter(|i| !refused.contains(i)).count();
                if accepted > 0 {
                    let total = self.counted_sent() + accepted as u32;
                    std::fs::write(&self.count_file, total.to_string())?;
                }
                self.settle(batch)?;
                Ok(Sent::Accepted {
                    accepted,
                    of: batch.len(),
                })
            }
            Ok(r) if matches!(r.status, 400 | 413) => {
                let _held = self.hold();
                self.settle(batch)?;
                Ok(Sent::Malformed {
                    records: batch.len(),
                    status: r.status,
                })
            }
            Ok(r) if r.status == 429 => {
                // The server took records until a limit was reached: keep only those it refused
                // for the limit (`why` begins `limit:`); the rest were taken, or refused for what
                // they are. A body Nexus cannot read keeps the whole batch.
                let reply = serde_json::from_str::<serde_json::Value>(&r.body).ok();
                if let Some(refused) = reply.as_ref().and_then(|v| v["refused"].as_array()) {
                    let limited: Vec<usize> = refused
                        .iter()
                        .filter(|x| x["why"].as_str().is_some_and(|w| w.starts_with("limit:")))
                        .filter_map(|x| x["i"].as_u64())
                        .map(|i| i as usize)
                        .collect();
                    let named: Vec<usize> = refused
                        .iter()
                        .filter_map(|x| x["i"].as_u64())
                        .map(|i| i as usize)
                        .collect();
                    let _held = self.hold();
                    let taken = (0..batch.len()).filter(|i| !named.contains(i)).count();
                    if taken > 0 {
                        let total = self.counted_sent() + taken as u32;
                        std::fs::write(&self.count_file, total.to_string())?;
                    }
                    let keep: Vec<&str> = (0..batch.len())
                        .filter(|i| limited.contains(i))
                        .map(|i| batch[i].as_str())
                        .collect();
                    self.settle_keeping(batch, &keep)?;
                }
                Ok(Sent::Kept {
                    status: r.status,
                    retry_after: r.retry_after,
                })
            }
            Ok(r) => Ok(Sent::Kept {
                status: r.status,
                retry_after: r.retry_after,
            }),
            Err(_) => Ok(Sent::Unreachable),
        }
    }

    /// Removes `batch` from the front of the outbox, only if the file still starts with it.
    /// Called with the lock held.
    fn settle(&self, batch: &[String]) -> io::Result<()> {
        self.settle_keeping(batch, &[])
    }

    /// [`Self::settle`], putting `keep` (lines of the batch, in order) back at the front.
    fn settle_keeping(&self, batch: &[String], keep: &[&str]) -> io::Result<()> {
        let text = self.contents();
        let lines: Vec<&str> = text.lines().collect();
        if lines.len() < batch.len() || !lines.iter().zip(batch).all(|(a, b)| a == b) {
            return Ok(());
        }
        let rest = keep
            .iter()
            .copied()
            .chain(lines[batch.len()..].iter().copied());
        self.write(&rest.collect::<Vec<_>>())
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
/// too old, post the oldest batch with no lock held ([`crate::osn::ask`], once the batch is read, so
/// that a slow disk does not stand between the settings and the request), and settle it by the reply.
pub fn upload_pass(
    osn: &Mutex<Osn>,
    outbox: &Outbox,
    poster: &dyn Poster,
    server: &str,
    now: impl Fn() -> u64,
) {
    if outbox.contents().is_empty() || !lock(osn).upload_due(now()) {
        return;
    }
    let pruned = outbox.prune(now());
    let batch = outbox.batch();
    if pruned.is_err() || batch.is_empty() {
        let mut o = lock(osn);
        if o.begin_upload(now()) {
            o.upload_done(now(), &Sent::Nothing);
        }
        return;
    }
    let body = body(&batch);
    let result = ask_post(osn, poster, &format!("{server}/v0/outcome"), |o| {
        o.begin_upload(now()).then_some(body)
    });
    let Some(result) = result else {
        return;
    };
    let refusal = result.as_ref().ok().map(|r| r.body.clone());
    let sent = match outbox.finish(&batch, result) {
        Ok(sent) => sent,
        Err(e) => {
            lock(osn).outbox_failed(&e.to_string());
            Sent::Nothing
        }
    };
    let mut o = lock(osn);
    o.upload_done(now(), &sent);
    // Refused for the operator's callsign: the next batch would be too, so nothing more goes.
    let me = o.own_call().unwrap_or_default();
    if refusal.is_some_and(|body| refuses_call(&body, &batch, &me)) {
        o.own_call_refused(&me);
    }
}

/// Whether `body`, the reply to `batch`, refuses a record under the callsign `me` for its `call`
/// field ([`call_refusals`]). A refused record kept from under an earlier callsign says nothing
/// about this one: it is dropped with the batch, and sending goes on. A refusal not placed on a
/// record of the batch (the request as a whole, an `i` outside it, a record whose `call` cannot
/// be read) counts as one of `me`, so a doubt stops sending rather than sends.
fn refuses_call(body: &str, batch: &[String], me: &str) -> bool {
    call_refusals(body).into_iter().any(|i| {
        let call = i
            .and_then(|i| batch.get(i as usize))
            .and_then(|l| serde_json::from_str::<serde_json::Value>(l).ok())
            .and_then(|r| r["call"].as_str().map(|c| c.trim().to_ascii_uppercase()));
        call.is_none_or(|c| c == me)
    })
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
            ..Default::default()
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
                false,
                Sent::Kept {
                    status: 422,
                    retry_after: None,
                },
            ),
            (
                status(429, ""),
                false,
                Sent::Kept {
                    status: 429,
                    retry_after: None,
                },
            ),
            (
                status(404, ""),
                false,
                Sent::Kept {
                    status: 404,
                    retry_after: None,
                },
            ),
            (
                status(500, ""),
                false,
                Sent::Kept {
                    status: 500,
                    retry_after: None,
                },
            ),
            (
                status(503, ""),
                false,
                Sent::Kept {
                    status: 503,
                    retry_after: None,
                },
            ),
            (
                status(204, ""),
                false,
                Sent::Kept {
                    status: 204,
                    retry_after: None,
                },
            ),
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

    /// The owner's ruling: the count is every record the server accepted, scored or not, a CQ
    /// answer or not. A refused index named twice, or one outside the batch, refuses nothing more.
    #[test]
    fn the_count_adds_every_record_the_server_accepted() {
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
                ok(r#"{"accepted":4,"refused":[{"i":1,"why":"too old"},{"i":1},{"i":9}]}"#),
            )
            .unwrap();
        assert_eq!(sent, Sent::Accepted { accepted: 4, of: 5 });
        assert_eq!(
            o.counted_sent(),
            4,
            "all but the refused JA1XYZ: the CQ answer and the unscored one too"
        );
        o.append(&[line(2000, "K1ABC")]).unwrap();
        o.finish(&o.batch(), ok("{}")).unwrap();
        assert_eq!(o.counted_sent(), 5, "a running total");
        assert_eq!(std::fs::read_to_string(o.count_file.clone()).unwrap(), "5");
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
    fn an_old_records_refusal_does_not_stop_a_valid_callsign() {
        let o = Outbox::new(&dir("rv-old-call"));
        // Operating as W9XYZ; a record still waits from when the call was VE3/W9XYZ (shaped as an
        // amateur callsign, so posted, but refused by a server judging the longest part only).
        let m = Mutex::new(osn(true, false));
        o.append(&[line(1000, "K1ABC").replace(r#""call":"W9XYZ""#, r#""call":"VE3/W9XYZ""#)])
            .unwrap();
        let mock = Mock::answering(vec![
            ok(
                r#"{"accepted":0,"refused":[{"i":0,"why":"call: must be an amateur callsign in capitals, at most 11 characters"}]}"#,
            ),
            ok(r#"{"accepted":1,"refused":[]}"#),
        ]);
        upload_pass(&m, &o, &mock, "http://mock", || 2000);
        assert_eq!(lock(&m).stopped_for(), None, "W9XYZ was never refused");
        o.append(&[line(2100, "JA1XYZ")]).unwrap();
        upload_pass(&m, &o, &mock, "http://mock", || 100_000);
        assert_eq!(mock.asked.borrow().len(), 2, "W9XYZ's own record goes");
    }

    /// Under a callsign that fails the network's rule nothing is sent, records included: one kept
    /// from under such a callsign (written before the rule, then the callsign corrected) is
    /// settled here, never posted and not counted, and the valid callsign's own record goes.
    #[test]
    fn a_record_under_a_callsign_the_network_does_not_take_is_never_posted() {
        let o = Outbox::new(&dir("not-amateur"));
        let m = Mutex::new(osn(true, false));
        o.append(&[
            line(1000, "K1ABC").replace(r#""call":"W9XYZ""#, r#""call":"W9XYZ1""#),
            line(1001, "JA1XYZ"),
        ])
        .unwrap();
        let mock = Mock::answering(vec![ok(r#"{"accepted":1,"refused":[]}"#)]);
        upload_pass(&m, &o, &mock, "http://mock", || 2000);
        let asked = mock.asked.borrow();
        assert_eq!(asked.len(), 1, "W9XYZ's own record goes");
        assert!(!asked[0].1.contains("W9XYZ1"), "never posted");
        assert!(asked[0].1.contains("JA1XYZ"));
        assert_eq!(o.contents(), "", "and nothing is left to send");
        assert_eq!(o.counted_sent(), 1, "only the record the server took");
        assert_eq!(lock(&m).stopped_for(), None);
    }

    /// A band-change record as 1.26.1 wrote it.
    fn band_change(t: u64, dx: &str) -> String {
        format!(
            r#"{{"kind":"qsy","v":1,"call":"W9XYZ","app":"nexus/1.26.1","t":{t},"band":"17m","mode":"FT8","me":"EN52","dx":"{dx}","surface":"spots","rule":"cluster","p":null,"shown":null,"ok":false,"logged":false,"decoded":false}}"#
        )
    }

    /// Band-change records an earlier version left waiting are never sent, however many stand in
    /// front: the call records beside them go at once, byte for byte, and only those are counted.
    #[test]
    fn band_changes_left_by_an_earlier_version_are_never_posted_and_cost_no_call() {
        let o = Outbox::new(&dir("qsy-left"));
        let calls = vec![line(1000, "K1ABC"), line(1100, "JA1XYZ")];
        let mut lines: Vec<String> = (0..BATCH as u64)
            .map(|i| band_change(900 + i, "DL1AAA"))
            .collect();
        lines.push(calls[0].clone());
        lines.push(band_change(1050, "G4AAA"));
        lines.push(calls[1].clone());
        o.append(&lines).unwrap();
        let m = Mutex::new(osn(true, false));
        let mock = Mock::answering(vec![ok(r#"{"accepted":2,"refused":[]}"#)]);
        upload_pass(&m, &o, &mock, "http://mock", || 2000);
        assert_eq!(mock.asked.borrow().len(), 1);
        assert_eq!(mock.asked.borrow()[0].1, body(&calls));
        assert_eq!((o.contents().as_str(), o.counted_sent()), ("", 2));
        assert!(lock(&m).status_line().starts_with("Last sent"));
    }

    /// At launch they go from the file itself, every other line staying as it was, a damaged or
    /// an old one too; a file with none is not touched, and no file is no error.
    #[test]
    fn band_changes_are_dropped_at_launch_and_nothing_else_is() {
        let d = dir("qsy-launch");
        let o = Outbox::new(&d);
        o.drop_band_changes().unwrap();
        assert!(!d.join(FILE_NAME).exists());
        let others = [
            line(1, "K1ABC"),
            r#"{"kind":"call","t":10"#.to_string(),
            line(2, "QSY1A"),
        ];
        o.append(&[
            band_change(1000, "K1ABC"),
            others[0].clone(),
            others[1].clone(),
            band_change(1001, "DL1AAA"),
            others[2].clone(),
        ])
        .unwrap();
        o.drop_band_changes().unwrap();
        assert_eq!(o.contents(), format!("{}\n", others.join("\n")));
        assert_eq!(o.counted_sent(), 0);
    }

    /// With nothing else waiting, they are dropped with no request and no error.
    #[test]
    fn an_outbox_of_only_band_changes_posts_nothing() {
        let o = Outbox::new(&dir("qsy-only"));
        o.append(&[band_change(1000, "K1ABC")]).unwrap();
        let m = Mutex::new(osn(true, false));
        let before = lock(&m).status_line().to_string();
        let mock = Mock::default();
        upload_pass(&m, &o, &mock, "http://mock", || 2000);
        assert!(mock.asked.borrow().is_empty());
        assert_eq!((o.contents().as_str(), o.counted_sent()), ("", 0));
        assert_eq!(lock(&m).status_line(), before);
    }

    #[test]
    fn a_refusal_of_the_current_callsign_among_old_ones_still_stops() {
        let o = Outbox::new(&dir("cur-call"));
        let m = Mutex::new(osn(true, false));
        o.append(&[
            line(1000, "K1ABC").replace(r#""call":"W9XYZ""#, r#""call":"VE3/W9XYZ""#),
            line(1001, "K1ABC"),
        ])
        .unwrap();
        let mock = Mock::answering(vec![ok(
            r#"{"accepted":1,"refused":[{"i":1,"why":"call: must be an amateur callsign in capitals, at most 11 characters"}]}"#,
        )]);
        upload_pass(&m, &o, &mock, "http://mock", || 2000);
        assert_eq!(lock(&m).stopped_for(), Some("W9XYZ"));
        assert_eq!(o.contents(), "", "both settled");
    }

    /// The network refuses records whose operator's callsign is not shaped as an amateur
    /// callsign; the next upload would only be refused again, so nothing more is sent.
    #[test]
    fn a_batch_refused_for_the_callsign_stops_sending() {
        let o = Outbox::new(&dir("own-call"));
        let m = Mutex::new(osn(true, false));
        o.append(&[line(1000, "K1ABC")]).unwrap();
        let mock = Mock::answering(vec![ok(
            r#"{"accepted":0,"refused":[{"i":0,"why":"call: must be an amateur callsign in capitals, at most 11 characters"}]}"#,
        )]);
        upload_pass(&m, &o, &mock, "http://mock", || 2000);
        o.append(&[line(2100, "JA1XYZ")]).unwrap();
        upload_pass(&m, &o, &mock, "http://mock", || 100_000);
        assert_eq!(mock.asked.borrow().len(), 1, "nothing after the refusal");
        assert_eq!(lock(&m).stopped_for(), Some("W9XYZ"));
    }

    /// A stand-in judging a batch as the server does: a body that is not JSON is refused whole
    /// (400); otherwise every record is judged on its own, and one it refuses is named by index in
    /// a 200 reply while the others are taken.
    struct Judge {
        asked: std::cell::RefCell<Vec<String>>,
    }

    impl Poster for Judge {
        fn take_present(&self, _: &Mutex<Osn>) -> bool {
            true
        }
        fn post_json(&self, _: crate::osn::Leave, _url: &str, body: &str) -> Result<Reply, String> {
            self.asked.borrow_mut().push(body.to_string());
            let Ok(v) = serde_json::from_str::<serde_json::Value>(body) else {
                return status(
                    400,
                    r#"{"accepted":0,"refused":[],"why":"body is not JSON"}"#,
                );
            };
            let records = v["records"].as_array().unwrap();
            let refused: Vec<usize> = (0..records.len())
                .filter(|i| records[*i]["band"].as_str().is_none())
                .collect();
            ok(&format!(
                r#"{{"accepted":{},"refused":[{}]}}"#,
                records.len() - refused.len(),
                refused
                    .iter()
                    .map(|i| format!(r#"{{"i":{i},"why":"band"}}"#))
                    .collect::<Vec<_>>()
                    .join(",")
            ))
        }
    }

    /// One bad line no longer costs the batch: a line that is not JSON (a damaged file) would make
    /// the whole body unreadable, so it is dropped before posting and the rest are sent and taken;
    /// a record the server refuses on its own goes alone.
    #[test]
    fn one_bad_record_does_not_cost_the_others_in_its_batch() {
        let o = Outbox::new(&dir("onebad"));
        let mut lines: Vec<String> = (0..5).map(|i| line(1000 + i, "K1ABC")).collect();
        lines.insert(2, r#"{"kind":"call","t":1001,"dx":"#.to_string()); // cut short
        lines.insert(4, line(1003, "JA1XYZ").replace(r#""band":"20m","#, "")); // refused alone
        o.append(&lines).unwrap();
        let m = Mutex::new(osn(true, false));
        let judge = Judge {
            asked: Default::default(),
        };
        upload_pass(&m, &o, &judge, "http://mock", || 2000);
        let asked = judge.asked.borrow();
        assert_eq!(asked.len(), 1);
        assert!(
            !asked[0].contains(lines[2].as_str()),
            "the damaged line is not posted"
        );
        assert_eq!(o.counted_sent(), 5, "the five good records were taken");
        assert_eq!(o.contents(), "", "and nothing is left to send");
    }

    /// A 429's `Retry-After` holds the next upload back until it passes, beyond the five minutes.
    #[test]
    fn a_429s_retry_after_holds_the_uploads() {
        let o = Outbox::new(&dir("retry"));
        o.append(&[line(1000, "K1ABC")]).unwrap();
        let m = Mutex::new(osn(true, false));
        let mock = Mock::answering(vec![
            Ok(Reply {
                status: 429,
                retry_after: Some(1800),
                ..Default::default()
            }),
            ok(r#"{"accepted":1,"refused":[]}"#),
        ]);
        for now in 2000..2000 + 1800 {
            upload_pass(&m, &o, &mock, "http://mock", || now);
        }
        assert_eq!(mock.asked.borrow().len(), 1, "nothing until it passes");
        assert_eq!(
            lock(&m).status_line(),
            "The server answered 429; the records not taken are kept and sent again in 30 minutes"
        );
        upload_pass(&m, &o, &mock, "http://mock", || 3800);
        assert_eq!(mock.asked.borrow().len(), 2);
        assert_eq!(o.contents(), "");
    }

    /// A 429 for a batch: the server took some records before the limit. Only those it refused
    /// with a `limit:` reason stay; the taken ones and the ones refused for what they are go.
    #[test]
    fn a_429_for_a_batch_keeps_only_the_records_refused_for_the_limit() {
        let o = Outbox::new(&dir("partial"));
        let lines: Vec<String> = (0..4).map(|i| line(1000 + i, "K1ABC")).collect();
        o.append(&lines).unwrap();
        o.append(&[line(2000, "JA1XYZ")]).unwrap(); // written while the request was out
        let got = o
            .finish(
                &lines,
                Ok(Reply {
                    status: 429,
                    body: r#"{"accepted":1,"refused":[{"i":1,"why":"band: must be 1 to 8 printable characters"},{"i":2,"why":"limit: 200 records an hour from one callsign at one address"},{"i":3,"why":"limit: 200 records an hour from one callsign at one address"}],"why":"limit: 200 records an hour from one callsign at one address"}"#.into(),
                    retry_after: Some(900),
                }),
            )
            .unwrap();
        assert_eq!(
            got,
            Sent::Kept {
                status: 429,
                retry_after: Some(900)
            }
        );
        assert_eq!(
            o.contents(),
            format!("{}\n{}\n{}\n", lines[2], lines[3], line(2000, "JA1XYZ")),
            "the two over the limit, then the newer line"
        );
        assert_eq!(o.counted_sent(), 1, "the one taken");
        // A 429 whose body cannot be read keeps the whole batch.
        let o = Outbox::new(&dir("partial2"));
        o.append(&lines).unwrap();
        o.finish(&lines, status(429, "not json")).unwrap();
        assert_eq!(o.contents().lines().count(), 4);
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
