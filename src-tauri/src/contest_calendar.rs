//! The outside contest calendar's list, kept: the feed is asked at most once in 24 hours.
//!
//! The Contests box asks [`contests`] when it opens and every 15 minutes it stands on the screen, in
//! every window it stands in. The calendar changes about once a day and its keeper pays for every
//! request, so the last good answer is kept with its time in the shared data folder
//! (`contest_calendar.json`, beside `tles.json`): a restart, a second window and a second Nexus on
//! the same folder all read that one file.
//!
//! **No answer.** The kept list stays, and the feed is asked again after an hour. The attempt is
//! written down BEFORE the request goes out, so a Nexus closed or ended in the middle of one, or a
//! second one starting beside it, counts it too. An answer with no contest in it is no answer: a
//! page that is not the feed must not replace a good list. Only with no list to show, and when the
//! request never reached the site (Nexus started before the network), the box's next look asks again.
//!
//! **Times are compared as distances.** A stamp ahead of the clock (the clock was wrong and has been
//! set back) counts by how far off it is, like one behind it, so a wrong clock never stops the
//! requests for more than a day past the right time, and a small correction asks nothing extra.
//!
//! **An old list.** Contests that are over are left out where the list is drawn. Past
//! [`SHOWN_SECS`] nothing of it is served, and the box says it loads once online.

use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

use propagation::live::contests::{ContestEvent, NoFeed};

/// The feed is asked at most once in this time.
const FRESH_SECS: u64 = 24 * 3600;
/// After a request with no answer, the next one waits this long.
const RETRY_SECS: u64 = 3600;
/// With no list to show and no connection at all, the box's next look asks again: a little under
/// the 15 minutes it looks at.
const OFFLINE_SECS: i64 = 14 * 60;
/// A list older than this is not shown.
const SHOWN_SECS: u64 = 10 * 86_400;

pub(crate) const FILE_NAME: &str = "contest_calendar.json";

/// What is kept: the last good list and two times (Unix seconds; 0: never). Nothing of the station's.
#[derive(serde::Serialize, serde::Deserialize, Default, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Kept {
    /// When `contests` was fetched.
    fetched_at: i64,
    /// When the feed was last asked, answered or not.
    attempted_at: i64,
    contests: Vec<ContestEvent>,
}

/// What could not be written to the data folder (full or read-only), so that a folder Nexus cannot
/// write to does not turn every look at the box into a request. Its lock is held across the request:
/// a second window waits and is served the same answer.
pub(crate) type Unsaved = Mutex<Option<Kept>>;

pub(crate) static UNSAVED: Unsaved = Mutex::new(None);

fn path(dir: &Path) -> PathBuf {
    dir.join(FILE_NAME)
}

/// What is kept in `dir`; nothing when there is no file, or none that can be read.
fn read(dir: &Path) -> Kept {
    std::fs::read_to_string(path(dir))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

/// Keep it in `dir`, or in memory when it cannot be written there.
fn keep(dir: &Path, unsaved: &mut Option<Kept>, kept: &Kept) {
    let written =
        serde_json::to_string(kept).is_ok_and(|text| crate::write_json_atomic(&path(dir), &text));
    *unsaved = (!written).then(|| kept.clone());
}

/// The contests to show now, asking the feed through `ask` only when that is due. `Err` when there
/// is no list at all; an empty list when the one there is has grown too old, so that a box that
/// still draws it drops it.
pub(crate) fn contests(
    dir: &Path,
    unsaved: &Unsaved,
    now: i64,
    ask: impl FnOnce() -> Result<Vec<ContestEvent>, NoFeed>,
) -> Result<Vec<ContestEvent>, String> {
    let mut unsaved = unsaved.lock().unwrap_or_else(PoisonError::into_inner);
    let mut kept = unsaved.clone().unwrap_or_else(|| read(dir));
    let mut why = "the contest calendar did not answer; asking again within the hour".to_string();
    if now.abs_diff(kept.fetched_at) >= FRESH_SECS && now.abs_diff(kept.attempted_at) >= RETRY_SECS
    {
        kept.attempted_at = now;
        keep(dir, &mut unsaved, &kept);
        match ask() {
            Ok(contests) if !contests.is_empty() => {
                kept.fetched_at = now;
                kept.contests = contests;
                keep(dir, &mut unsaved, &kept);
            }
            Ok(_) => {}
            Err(e) => {
                if !e.reached && now.abs_diff(kept.fetched_at) > SHOWN_SECS {
                    // Dated back, so that it is due again after OFFLINE_SECS.
                    kept.attempted_at = now - RETRY_SECS as i64 + OFFLINE_SECS;
                    keep(dir, &mut unsaved, &kept);
                }
                why = e.why;
            }
        }
    }
    if kept.fetched_at == 0 {
        return Err(why);
    }
    if now.abs_diff(kept.fetched_at) > SHOWN_SECS {
        kept.contests.clear();
    }
    Ok(kept.contests)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    const NOW: i64 = 1_798_700_000;
    const MIN: i64 = 60;
    const HOUR: i64 = 3600;
    const DAY: i64 = 86_400;

    fn list(name: &str) -> Vec<ContestEvent> {
        vec![ContestEvent {
            name: name.into(),
            start_unix: NOW + 5 * DAY,
            end_unix: NOW + 6 * DAY,
            url: Some("https://www.contestcalendar.com/weeklycontdetails.php?ref=1".into()),
        }]
    }

    /// The stand-in feed: it counts the requests it gets.
    #[derive(Default)]
    struct Feed(AtomicUsize);

    impl Feed {
        fn asked(&self) -> usize {
            self.0.load(Ordering::SeqCst)
        }
        fn answers(&self, name: &str) -> Result<Vec<ContestEvent>, NoFeed> {
            self.0.fetch_add(1, Ordering::SeqCst);
            Ok(list(name))
        }
        /// Asked, and no usable answer.
        fn silent(&self) -> Result<Vec<ContestEvent>, NoFeed> {
            self.0.fetch_add(1, Ordering::SeqCst);
            Err(NoFeed {
                why: "403".into(),
                reached: true,
            })
        }
        /// No connection: the question never reached the site.
        fn offline(&self) -> Result<Vec<ContestEvent>, NoFeed> {
            self.0.fetch_add(1, Ordering::SeqCst);
            Err(NoFeed {
                why: "no route to host".into(),
                reached: false,
            })
        }
    }

    /// One Nexus: its data folder, and what it holds in memory (a new one is a restart).
    fn dir(tag: &str) -> PathBuf {
        crate::shared_data_dir().join(tag)
    }

    #[test]
    fn a_box_left_open_all_day_asks_once() {
        let (dir, mem, feed) = (dir("open"), Unsaved::default(), Feed::default());
        for quarter in 0..96 {
            let got = contests(&dir, &mem, NOW + quarter * 15 * MIN, || feed.answers("A"));
            assert_eq!(got, Ok(list("A")));
        }
        assert_eq!(feed.asked(), 1, "requests in 24 hours");
        let got = contests(&dir, &mem, NOW + DAY, || feed.answers("B"));
        assert_eq!(
            (got, feed.asked()),
            (Ok(list("B")), 2),
            "due after 24 hours"
        );
    }

    #[test]
    fn a_restart_asks_nothing_new() {
        let (dir, feed) = (dir("restart"), Feed::default());
        for start in 0..5 {
            let got = contests(&dir, &Unsaved::default(), NOW + start * HOUR, || {
                feed.answers("A")
            });
            assert_eq!(got, Ok(list("A")));
        }
        assert_eq!(feed.asked(), 1);
    }

    #[test]
    fn two_windows_opened_together_ask_once() {
        let (dir, mem, feed) = (dir("windows"), Unsaved::default(), Feed::default());
        std::thread::scope(|s| {
            for _ in 0..2 {
                s.spawn(|| {
                    let got = contests(&dir, &mem, NOW, || {
                        std::thread::sleep(std::time::Duration::from_millis(100));
                        feed.answers("A")
                    });
                    assert_eq!(got, Ok(list("A")));
                });
            }
        });
        assert_eq!(feed.asked(), 1);
    }

    /// A second Nexus on the same folder starts while the first still waits for the feed.
    #[test]
    fn a_second_nexus_does_not_ask_while_the_first_waits() {
        let (dir, feed) = (dir("second"), Feed::default());
        let first = contests(&dir, &Unsaved::default(), NOW, || {
            let second = contests(&dir, &Unsaved::default(), NOW, || feed.answers("B"));
            assert!(second.is_err(), "nothing is kept yet: {second:?}");
            feed.answers("A")
        });
        assert_eq!((first, feed.asked()), (Ok(list("A")), 1));
    }

    #[test]
    fn no_answer_keeps_the_last_list_and_waits_an_hour() {
        let (dir, mem, feed) = (dir("silent"), Unsaved::default(), Feed::default());
        contests(&dir, &mem, NOW, || Ok(list("A"))).unwrap();
        for quarter in 0..8 {
            let at = NOW + DAY + quarter * 15 * MIN;
            assert_eq!(contests(&dir, &mem, at, || feed.silent()), Ok(list("A")));
        }
        assert_eq!(feed.asked(), 2, "two hours without an answer: one an hour");
        let got = contests(&dir, &mem, NOW + DAY + 2 * HOUR, || feed.answers("B"));
        assert_eq!(got, Ok(list("B")));
    }

    #[test]
    fn nothing_kept_and_no_answer_is_an_error_and_waits_too() {
        let (dir, feed) = (dir("never"), Feed::default());
        for quarter in 0..4 {
            let at = NOW + quarter * 15 * MIN;
            assert!(contests(&dir, &Unsaved::default(), at, || feed.silent()).is_err());
        }
        assert_eq!(feed.asked(), 1);
    }

    #[test]
    fn started_before_the_network_the_next_look_asks_again() {
        let (dir, mem, feed) = (dir("offline"), Unsaved::default(), Feed::default());
        assert!(contests(&dir, &mem, NOW, || feed.offline()).is_err());
        assert!(contests(&dir, &mem, NOW + MIN, || feed.offline()).is_err());
        assert_eq!(feed.asked(), 1, "a second window a minute later");
        let got = contests(&dir, &mem, NOW + 15 * MIN, || feed.answers("A"));
        assert_eq!(got, Ok(list("A")));
        // With a list to show there is no hurry: the hour, connection or not.
        let feed = Feed::default();
        for quarter in 0..4 {
            let at = NOW + 2 * DAY + quarter * 15 * MIN;
            assert_eq!(contests(&dir, &mem, at, || feed.offline()), Ok(list("A")));
        }
        assert_eq!(feed.asked(), 1);
    }

    #[test]
    fn an_answer_without_a_contest_does_not_replace_the_list() {
        let (dir, mem) = (dir("empty"), Unsaved::default());
        contests(&dir, &mem, NOW, || Ok(list("A"))).unwrap();
        assert_eq!(
            contests(&dir, &mem, NOW + DAY, || Ok(vec![])),
            Ok(list("A"))
        );
    }

    #[test]
    fn a_clock_set_back_asks_again_and_a_small_correction_does_not() {
        let (dir, mem, feed) = (dir("clock"), Unsaved::default(), Feed::default());
        contests(&dir, &mem, NOW + 400 * DAY, || Ok(list("A"))).unwrap();
        let got = contests(&dir, &mem, NOW, || feed.answers("B"));
        assert_eq!((got, feed.asked()), (Ok(list("B")), 1), "over a year ahead");
        let got = contests(&dir, &mem, NOW - 5 * MIN, || feed.answers("C"));
        assert_eq!(
            (got, feed.asked()),
            (Ok(list("B")), 1),
            "five minutes ahead"
        );
    }

    #[test]
    fn a_list_over_ten_days_old_is_not_served() {
        let (dir, mem, feed) = (dir("old"), Unsaved::default(), Feed::default());
        contests(&dir, &mem, NOW, || Ok(list("A"))).unwrap();
        let at = |t: i64| contests(&dir, &mem, t, || feed.silent());
        assert_eq!(at(NOW + 10 * DAY), Ok(list("A")));
        assert_eq!(at(NOW + 10 * DAY + HOUR), Ok(vec![]));
    }

    #[test]
    fn a_folder_that_cannot_be_written_still_asks_once() {
        let (dir, mem, feed) = (dir("blocked"), Unsaved::default(), Feed::default());
        // A folder in the file's place: neither read nor written.
        std::fs::create_dir_all(path(&dir)).unwrap();
        for quarter in 0..4 {
            let got = contests(&dir, &mem, NOW + quarter * 15 * MIN, || feed.answers("A"));
            assert_eq!(got, Ok(list("A")));
        }
        assert_eq!(feed.asked(), 1);
    }

    /// Two times and the feed's own list: no call, grid or path of the operator's.
    #[test]
    fn the_kept_file_holds_two_times_and_the_list_only() {
        let dir = dir("content");
        contests(&dir, &Unsaved::default(), NOW, || Ok(list("A"))).unwrap();
        let text = std::fs::read_to_string(path(&dir)).expect("the kept file");
        let got: serde_json::Value = serde_json::from_str(&text).unwrap();
        let want = serde_json::json!({
            "fetchedAt": NOW, "attemptedAt": NOW, "contests": [{
                "name": "A", "startUnix": NOW + 5 * DAY, "endUnix": NOW + 6 * DAY,
                "url": "https://www.contestcalendar.com/weeklycontdetails.php?ref=1",
            }],
        });
        assert_eq!(got, want);
    }
}
