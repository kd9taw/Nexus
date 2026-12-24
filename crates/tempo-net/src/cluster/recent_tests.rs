//! The question for a node's recent spots and its answer, against scripted nodes: no test here
//! reaches the real network.

use super::super::{pump, ClusterSession, SpotBuffer, LIVE_TIMING, *};
use super::*;
use std::cell::RefCell;
use std::collections::VecDeque;
use std::sync::atomic::AtomicBool;

const PROMPT: &str = "W9XYZ de TEST-1 24-Dec-2026 0840Z dxspider >\r\n";
const LIVE: &str =
    "DX de W3LPL:     14025.0  UA9CDC       CW 599                         0840Z\r\n";

/// A line as DXSpider's `Spot::formatl` writes it.
fn line(khz: f64, dx: &str, at: &str, comment: &str, by: &str) -> String {
    format!("{khz:9.1} {dx:<11} {at} {comment:<28}<{by}>\r\n")
}

/// A Unix time as a node writes it: `24-Dec-2026 0840Z`.
fn date_time(unix: i64) -> String {
    let at = format!("{:02}{:02}Z", unix / 3600 % 24, unix / 60 % 60);
    let year = 1970 + unix / 31_556_952;
    // By day first: the parser reads 30-Feb as 1-Mar.
    (year - 1..=year + 1)
        .flat_map(|y| (1..=31).flat_map(move |d| (0..12).map(move |m| (y, m, d))))
        .map(|(y, m, d)| {
            let month = &"JanFebMarAprMayJunJulAugSepOctNovDec"[m * 3..m * 3 + 3];
            format!("{d:>2}-{month}-{y}")
        })
        .find(|date| cluster_time(date.trim(), &at) == Some(unix / 60 * 60))
        .map(|date| format!("{date} {at}"))
        .expect("a date")
}

#[derive(Default)]
struct Heard {
    sent: String,
    live: Vec<String>,
    /// Call and age in seconds.
    past: Vec<(String, u64)>,
}

/// One session with a node that sends `chunks`, then closes.
fn session(host: &str, asks: &Mutex<RecentAsks>, wanted: bool, chunks: &[&str]) -> Heard {
    struct Node(VecDeque<Vec<u8>>);
    impl std::io::Read for Node {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            let Some(mut c) = self.0.pop_front() else {
                return Ok(0);
            };
            let n = c.len().min(buf.len());
            buf[..n].copy_from_slice(&c[..n]);
            if n < c.len() {
                self.0.push_front(c.split_off(n));
            }
            Ok(n)
        }
    }
    let node = Node(chunks.iter().map(|c| c.as_bytes().to_vec()).collect());
    let mut sent = Vec::new();
    let mut live = Vec::new();
    let past = RefCell::new(Vec::new());
    let wanted = move || wanted;
    let mut on_past =
        |s: &ClusterSpot, age: Duration| past.borrow_mut().push((s.dx_call.clone(), age.as_secs()));
    let mut up = CatchUp {
        asks,
        wanted: &wanted,
        on_past: &mut on_past,
        on_silent: &mut || {},
    };
    let mut asking = Asking::new(host, &mut up);
    pump(
        node,
        &mut sent,
        "W9XYZ",
        &mut |s| live.push(s.dx_call.clone()),
        &AtomicBool::new(false),
        &AtomicBool::new(false),
        &Mutex::default(),
        LIVE_TIMING,
        &mut || {},
        Some(&mut asking),
    );
    asking.ended(Instant::now());
    Heard {
        sent: String::from_utf8(sent).unwrap(),
        live,
        past: past.into_inner(),
    }
}

fn one(chunks: &[&str]) -> Heard {
    session("node.example:7300", &Mutex::default(), true, chunks)
}

/// Promise: after the login the node is asked once, and its answer is read, whichever way round it
/// runs, beside the live spots.
#[test]
fn a_node_is_asked_once_after_the_login_and_its_answer_is_read() {
    let newest_first = [
        line(14025.0, "3Y0J", "24-Dec-2026 0838Z", "up 2", "DL1ABC"),
        line(
            50313.0,
            "TA7AZC",
            "24-Dec-2026 0830Z",
            "<ES> FT8 -6 dB",
            "UA4AQL",
        ),
    ];
    let oldest_first = [newest_first[1].clone(), newest_first[0].clone()];
    let (older, newer) = (("TA7AZC", 600), ("3Y0J", 120));
    for answer in [newest_first.concat(), oldest_first.concat()] {
        let h = one(&["login: ", PROMPT, &answer, PROMPT, LIVE, PROMPT]);
        assert_eq!(h.sent, "W9XYZ\r\nSH/DX/50\r\n");
        let want = [older, newer].map(|(c, a)| (c.to_string(), a));
        assert_eq!(h.past, want, "handed over oldest first");
        assert_eq!(h.live, ["UA9CDC"], "live spots go on");
    }
}

/// The question waits until the node has taken the login: what follows the callsign may be a
/// question for a password. A live spot says so as well as a prompt.
#[test]
fn nothing_is_asked_before_the_node_has_taken_the_login() {
    let h = one(&["login: ", "password: ", "Welcome\r\n"]);
    assert!(!h.sent.contains("SH/DX"), "sent {:?}", h.sent);
    let h = one(&["login: ", LIVE, "Welcome\r\n"]);
    assert!(h.sent.ends_with("SH/DX/50\r\n"), "sent {:?}", h.sent);
    // A prompt with no line end after it.
    let h = one(&["login: ", PROMPT.trim_end(), "\r\n"]);
    assert!(h.sent.ends_with("SH/DX/50\r\n"), "sent {:?}", h.sent);
}

/// Promise: a refusal or an answer in a shape Nexus does not know loses nothing.
#[test]
fn a_refusal_or_an_unknown_shape_loses_nothing() {
    for answer in [
        "sh/dx: '50' not found\r\n",
        "14025.0 3Y0J 0838Z 24-Dec up 2 DL1ABC\r\n",
        "DX de DL1ABC-@: nonsense\r\n",
        "\r\n",
    ] {
        let h = one(&["login: ", PROMPT, answer, LIVE]);
        assert_eq!(h.past, [], "{answer:?}");
        assert_eq!(h.live, ["UA9CDC"], "{answer:?}");
    }
}

/// …and is said once, when the time for an answer is over; an answer that could be read says
/// nothing, however old its spots.
#[test]
fn a_node_that_gives_nothing_readable_is_named_once() {
    let t = Instant::now();
    let spot = parse_past_spot(line(14025.0, "3Y0J", "20-Dec-2026 0838Z", "", "DL1ABC").trim_end());
    let (spot, made) = spot.unwrap();
    for (answered, want) in [(false, 1), (true, 0)] {
        let asks = Mutex::default();
        let mut silent = 0;
        let mut on_silent = || silent += 1;
        let mut up = CatchUp {
            asks: &asks,
            wanted: &|| true,
            on_past: &mut |_, _| {},
            on_silent: &mut on_silent,
        };
        let mut a = Asking::new("n", &mut up);
        a.prompted(None, t);
        assert!(a.poll(t));
        if answered {
            a.line(&spot, made, t);
        }
        for s in [59, 60, 61, 500] {
            assert!(!a.poll(t + Duration::from_secs(s)));
        }
        assert_eq!(silent, want, "answered: {answered}");
    }
}

/// Promise: the age is the node's clock less the line's own date and time, over midnight and the
/// new year, whatever this computer's clock says (it reads 2026 or later here, the node 2025).
#[test]
fn a_spot_is_as_old_as_the_nodes_own_clock_says() {
    let prompt = "W9XYZ de TEST-1  1-Jan-2025 0005Z dxspider >\r\n";
    let answer = [
        line(14025.0, "K1NOW", " 1-Jan-2025 0005Z", "", "DL1ABC"),
        line(14026.0, "K2LAST", "31-Dec-2024 2355Z", "", "DL1ABC"),
        line(14027.0, "K3DAY", "31-Dec-2024 0005Z", "", "DL1ABC"),
        line(14028.0, "K4SKEW", " 1-Jan-2025 0007Z", "", "DL1ABC"),
        line(14029.0, "K5AHEAD", " 1-Jan-2025 0008Z", "", "DL1ABC"),
    ]
    .concat();
    let h = one(&["login: ", prompt, &answer]);
    let want = [
        ("K4SKEW", 0),
        ("K3DAY", 86_400),
        ("K2LAST", 600),
        ("K1NOW", 0),
    ];
    assert_eq!(h.past, want.map(|(c, a)| (c.to_string(), a)));
}

/// With no date in its prompt, the node's clock is the time on its last live spot.
#[test]
fn a_live_spot_gives_the_clock_when_the_prompt_does_not() {
    let asks = Mutex::default();
    let ages = RefCell::new(Vec::new());
    let mut up = CatchUp {
        asks: &asks,
        wanted: &|| true,
        on_past: &mut |_, age| ages.borrow_mut().push(age.as_secs()),
        on_silent: &mut || {},
    };
    let mut a = Asking::new("n", &mut up);
    let t = Instant::now();
    let mut live = parse_dx_spot(LIVE.trim_end()).unwrap();
    live.time_utc = Some("0002Z".into());
    // This computer is 14 minutes behind: 2348Z the day before.
    let midnight = cluster_time("24-Dec-2026", "0000Z").unwrap();
    a.live_spot(&live, midnight - 720, t);
    assert!(a.poll(t));
    a.line(&live, midnight - 180, t);
    a.ended(t);
    assert_eq!(*ages.borrow(), [300]);
}

/// Promise: never more than one question to a node in ten minutes, and after a drop only when it
/// was away two minutes or more.
#[test]
fn a_node_that_bounces_is_not_asked_again_and_again() {
    let t = Instant::now();
    let min = |m: u64| t + Duration::from_secs(m * 60);
    let asks = Mutex::default();
    let mut up = CatchUp {
        asks: &asks,
        wanted: &|| true,
        on_past: &mut |_, _| {},
        on_silent: &mut || {},
    };
    let mut login = |at: Instant, until: Instant| {
        let mut a = Asking::new("n", &mut up);
        a.prompted(None, at);
        let mut asked = Vec::new();
        let mut now = at;
        while now < until {
            if a.poll(now) {
                asked.push(now.duration_since(t).as_secs() / 60);
            }
            now += Duration::from_secs(30);
        }
        a.ended(until);
        asked
    };
    let none = Vec::<u64>::new();
    assert_eq!(login(min(0), min(1)), [0], "the first login");
    assert_eq!(login(min(2), min(3)), none, "back in a minute");
    assert_eq!(login(min(6), min(7)), none, "away three, asked six ago");
    assert_eq!(
        login(min(9), min(20)),
        [10],
        "due, but not before the ten are up"
    );
    assert_eq!(
        login(min(21), min(40)),
        none,
        "back in a minute, however long it stays"
    );
    assert_eq!(login(min(45), min(46)), [45], "away five minutes");
    // Another node has its own count.
    let h = session("other", &asks, true, &["login: ", PROMPT, "\r\n"]);
    assert!(h.sent.contains("SH/DX/50"));
}

/// Promise: nothing is asked while spots are not wanted, nor by the feed the skimmers run on.
#[test]
fn nothing_is_asked_when_spots_are_not_wanted() {
    let asks = Mutex::default();
    let h = session("n", &asks, false, &["login: ", PROMPT, LIVE]);
    assert_eq!(h.sent, "W9XYZ\r\n");
    assert_eq!(h.live, ["UA9CDC"], "control: the session ran");
    let mut sent = Vec::new();
    let feed = format!("{PROMPT}{LIVE}\r\n");
    pump(
        ["login: ".as_bytes(), feed.as_bytes()].concat().as_slice(),
        &mut sent,
        "W9XYZ",
        &mut |_| {},
        &AtomicBool::new(false),
        &AtomicBool::new(false),
        &Mutex::default(),
        LIVE_TIMING,
        &mut || {},
        None,
    );
    assert!(!String::from_utf8(sent).unwrap().contains("SH/DX"));
}

/// Promise: a hostile answer fills nothing and sends nothing.
#[test]
fn a_hostile_answer_is_bounded_and_sends_nothing() {
    let endless: String = (0..5000)
        .map(|i| {
            line(
                14000.0,
                &format!("K{}A{i}", i % 10),
                "24-Dec-2026 0838Z",
                "",
                "DL1ABC",
            )
        })
        .collect();
    let h = one(&["login: ", PROMPT, &endless]);
    assert_eq!(h.past.len(), LINES);
    assert_eq!(h.sent, "W9XYZ\r\nSH/DX/50\r\n");

    let ok = "24-Dec-2026 0838Z";
    let long = "x".repeat(300);
    for bad in [
        line(14000.0, "K1ABC", ok, &long, "DL1ABC"),
        line(14000.0, "K1ABC", ok, "a\u{7}b", "DL1ABC"),
        line(14000.0, "K1ABC", ok, "a\rDX 14000 K1ABC", "DL1ABC"),
        line(14000.0, "K1\u{202e}ABC", ok, "", "DL1ABC"),
        line(14000.0, "K1ABCDEFGHIJKLMNOP", ok, "", "DL1ABC"),
        line(14000.0, "K1ABC", ok, "", "SH/DX 1;BYE"),
        line(-1.0, "K1ABC", ok, "", "DL1ABC"),
        line(f64::NAN, "K1ABC", ok, "", "DL1ABC"),
        line(f64::INFINITY, "K1ABC", ok, "", "DL1ABC"),
        line(14000.0, "K1ABC", "99-Dec-2026 0838Z", "", "DL1ABC"),
        line(
            14000.0,
            "K1ABC",
            "24-Dec-99999999999999999999 0838Z",
            "",
            "DL1ABC",
        ),
        line(14000.0, "K1ABC", "24-Dec-2026 9999Z", "", "DL1ABC"),
    ] {
        assert_eq!(parse_past_spot(bad.trim_end()), None, "{bad:?}");
    }
    // CONTROL: the same line, well formed.
    assert!(parse_past_spot(line(14000.0, "K1ABC", ok, "", "DL1ABC").trim_end()).is_some());
}

/// The prompt names the station with or without its SSID, and nobody else's prompt counts.
#[test]
fn the_command_prompt_is_known_with_or_without_an_ssid() {
    let time = Some(cluster_time("24-Dec-2026", "0840Z"));
    for call in ["W9XYZ", "W9XYZ-1"] {
        assert_eq!(command_prompt(PROMPT, call).map(|p| p.0), time, "{call}");
    }
    let undated = command_prompt("w9xyz-1 de TEST >", "W9XYZ-1");
    assert_eq!(undated, Some((None, "")));
    for line in ["W1AW de TEST >", "W9XYZ says hello >", "W9XYZ de TEST"] {
        assert_eq!(command_prompt(line, "W9XYZ"), None, "{line}");
    }
}

/// The spotters nodes really write are all read, as the live line reads them.
#[test]
fn every_kind_of_spotter_is_read() {
    for by in ["DL1ABC", "K1TTT-#", "W3LPL-2", "IK5PWJ-@", "EA8/G3XYZ/P"] {
        let l = line(14025.0, "3Y0J", "24-Dec-2026 0838Z", "up 2", by);
        let read = parse_past_spot(l.trim_end()).map(|(s, _)| s.spotter);
        assert_eq!(read.as_deref(), Some(by));
    }
}

/// An answer that comes after its time, or that nobody asked for, is not read.
#[test]
fn a_line_nobody_is_waiting_for_is_not_read() {
    let old = line(14025.0, "3Y0J", "24-Dec-2026 0838Z", "", "DL1ABC");
    assert_eq!(one(&["login: ", &old]).past, []);
}

/// The answer reads the same wherever the stream is cut.
#[test]
fn the_answer_reads_the_same_however_it_is_cut() {
    let text = [
        PROMPT.to_string(),
        line(14025.0, "3Y0J", "24-Dec-2026 0838Z", "up <2>", "DL1ABC"),
        LIVE.to_string(),
        line(7025.0, "K1ABC/P", " 4-Dec-2026 0838Z", "", "DL1ABC-2"),
    ]
    .concat();
    let read = |cut: usize| {
        let mut s = ClusterSession::new("W9XYZ");
        s.feed("login: ");
        let mut all = s.feed(&text[..cut]);
        all.extend(s.feed(&text[cut..]));
        all.retain(|a| !matches!(a, Action::Prompt(_)));
        all
    };
    let whole = read(0);
    assert_eq!(whole.len(), 3);
    for cut in 1..text.len() {
        assert_eq!(read(cut), whole, "cut at {cut}");
    }
}

fn spot(dx: &str, by: &str, comment: &str) -> ClusterSpot {
    ClusterSpot {
        spotter: by.into(),
        dx_call: dx.into(),
        freq_khz: 50_313.0,
        comment: comment.into(),
        time_utc: None,
        received_unix: 0,
        corroborators: Vec::new(),
        rbn: false,
    }
}

const NOW: u64 = 1_800_000_000;

fn past(b: &mut SpotBuffer, now: Instant, s: ClusterSpot, age: u64) {
    b.push_past_at(now, NOW, s, Duration::from_secs(age), |_, _| 0);
}

fn rows(b: &SpotBuffer, now: Instant, within: u64) -> Vec<(String, u64)> {
    b.recent_within(now, Duration::from_secs(within))
        .into_iter()
        .map(|s| (s.dx_call, s.received_unix))
        .collect()
}

/// Promise: a past spot stands at its own age, leaves the lists by it, and is not live.
#[test]
fn a_past_spot_stands_and_leaves_by_its_own_age() {
    let t = Instant::now();
    let mut b = SpotBuffer::new(100);
    b.push_at(t, spot("K1LIVE", "W1AAA", ""));
    past(&mut b, t, spot("K2TEN", "W1AAA", ""), 600);
    past(&mut b, t, spot("K3FIVE", "W1AAA", ""), 300);
    past(&mut b, t, spot("K4OLD", "W1AAA", ""), 1201);
    let calls = |r: Vec<(String, u64)>| r.into_iter().map(|r| r.0).collect::<Vec<_>>();
    let all = rows(&b, t, 1200);
    assert_eq!(all[0], ("K2TEN".into(), NOW - 600));
    assert_eq!(all[1], ("K3FIVE".into(), NOW - 300));
    assert_eq!(calls(all), ["K2TEN", "K3FIVE", "K1LIVE"], "oldest first");
    assert_eq!(calls(rows(&b, t, 400)), ["K3FIVE", "K1LIVE"]);
    let later = t + Duration::from_secs(601);
    assert_eq!(calls(rows(&b, later, 1200)), ["K3FIVE", "K1LIVE"]);
    let names = |v: Vec<ClusterSpot>| v.into_iter().map(|s| s.dx_call).collect::<Vec<_>>();
    let window = Duration::from_secs(1200);
    assert_eq!(names(b.live_within(t, window)), ["K1LIVE"]);
    assert_eq!(names(b.past_within(t, window)), ["K2TEN", "K3FIVE"]);
    assert_eq!(names(b.live_only().recent()), ["K1LIVE"]);
    // Spotted live, it is a live spot like any other.
    b.push_at(t, spot("K2TEN", "W1BBB", ""));
    assert_eq!(names(b.live_only().recent()), ["K1LIVE", "K2TEN"]);
}

/// Promise: a newer or live row stays as it is, and only another spotter is another voice.
#[test]
fn a_past_spot_never_replaces_a_newer_one_nor_counts_a_voice_twice() {
    let t = Instant::now();
    let mut b = SpotBuffer::new(100);
    b.push_at(t, spot("3Y0J", "W1AAA", "live"));
    let soon = t + Duration::from_secs(20);
    // The same spot, from this node's answer and a second node's: made in this very minute.
    past(&mut b, soon, spot("3Y0J", "W1AAA", "live"), 0);
    past(&mut b, soon, spot("3Y0J", "w1aaa", "live"), 60);
    past(&mut b, soon, spot("3Y0J", "W1BBB", "older"), 300);
    past(&mut b, soon, spot("3Y0J", "W1BBB", "older"), 300);
    let r = b.recent();
    assert_eq!(r.len(), 1);
    assert_eq!(
        (r[0].spotter.as_str(), r[0].comment.as_str()),
        ("W1AAA", "live")
    );
    assert_eq!(r[0].corroborators, ["W1BBB"]);
    assert_eq!(b.live_only().recent()[0].comment, "live");

    // Between past spots the newest stands, whichever comes first.
    for order in [[300, 600], [600, 300]] {
        let mut b = SpotBuffer::new(100);
        for age in order {
            past(
                &mut b,
                t,
                spot("3Y0J", &format!("W{}X", age / 100), ""),
                age,
            );
        }
        let r = b.recent();
        assert_eq!((r.len(), r[0].spotter.as_str()), (1, "W3X"), "{order:?}");
        assert_eq!(r[0].corroborators, ["W6X"], "{order:?}");
    }
}

/// A live row the answer has a newer spot for keeps the time it was last live.
#[test]
fn a_newer_past_spot_does_not_make_a_station_live_again() {
    let t = Instant::now();
    let mut b = SpotBuffer::new(100);
    let mut live = spot("3Y0J", "W1AAA", "live");
    live.received_unix = NOW - 900;
    b.push_at(t, live);
    let now = t + Duration::from_secs(900);
    past(&mut b, now, spot("3Y0J", "W1BBB", "newer"), 300);
    assert_eq!(rows(&b, now, 1200), [("3Y0J".into(), NOW - 300)]);
    assert!(b.live_within(now, Duration::from_secs(600)).is_empty());
    let last = b.live_within(now, Duration::from_secs(900));
    assert_eq!(last[0].received_unix, NOW - 900);
}

/// At its ceiling the buffer gives up no newer spot for an older one.
#[test]
fn a_full_buffer_keeps_its_newer_spots() {
    let t = Instant::now();
    let mut b = SpotBuffer::new(2);
    b.push_at(t, spot("K1A", "W1AAA", ""));
    b.push_at(t, spot("K1B", "W1AAA", ""));
    past(&mut b, t, spot("K1C", "W1AAA", ""), 300);
    assert_eq!(rows(&b, t, 1200).len(), 2);
    assert!(b.recent().iter().all(|s| s.dx_call != "K1C"));
}

/// CONTROL for [`date_time`]: the dates it writes are the calendar's.
#[test]
fn the_tests_own_dates_are_right() {
    for (unix, want) in [
        (1_798_761_600, " 1-Jan-2027 0000Z"),
        (1_798_761_540, "31-Dec-2026 2359Z"),
        (1_835_481_600, " 1-Mar-2028 0000Z"),
        (1_835_481_540, "29-Feb-2028 2359Z"),
    ] {
        assert_eq!(date_time(unix), want);
    }
}

/// Promise: a prompt ends at its own `>`. When the first line of the answer is glued to it, the date
/// of that old spot is not the node's clock, and the spot is read like the others. Two of these
/// prompts name no date, so the day comes from this computer's clock, and so do the lines here.
#[test]
fn a_prompt_glued_to_the_answer_takes_no_date_from_it() {
    let now = unix_now() / 60 * 60;
    let ago = |min: i64| date_time(now - min * 60);
    let clock = ago(0);
    let live = live_line("UA9CDC", clock.split_once(' ').unwrap().1);
    let answer = [
        line(14025.0, "K1OLD", &ago(60), "", "DL1ABC"),
        line(14026.0, "K2MID", &ago(59), "", "DL1ABC"),
        line(14027.0, "K3NEW", &ago(2), "", "DL1ABC"),
    ]
    .concat();
    let want = [("K1OLD", 3600), ("K2MID", 3540), ("K3NEW", 120)];
    let want = want.map(|(c, a)| (c.to_string(), a));
    for prompt in [
        "W9XYZ de TEST-1 >",
        "W9XYZ de TEST-1 0840Z arc >",
        &format!("W9XYZ de TEST-1 {clock} dxspider >"),
    ] {
        let glued = format!("{prompt}{answer}");
        assert_eq!(one(&["login: ", &live, &glued]).past, want, "{prompt}");
        // The prompt first, then the answer.
        let h = one(&["login: ", &live, prompt, &answer]);
        assert_eq!(h.past, want, "in two pieces: {prompt}");
    }
    // Without its `>` it is no prompt, and the date is the spot's.
    let l = "W9XYZ de TEST-1 14025.0 K1OLD 24-Dec-2026 0740Z <DL1ABC>";
    assert_eq!(command_prompt(l, "W9XYZ"), None);
}

/// Promise: a prompt without a line end swallows no spot after it, wherever the stream is cut.
#[test]
fn a_prompt_without_a_line_end_swallows_no_spot() {
    let past = line(14025.0, "3Y0J", "24-Dec-2026 0838Z", "", "DL1ABC");
    for prompt in ["W9XYZ de TEST-1 >", PROMPT.trim_end()] {
        let text = [prompt, LIVE, prompt, prompt, LIVE, prompt, &past].concat();
        for cut in 0..text.len() {
            let mut s = ClusterSession::new("W9XYZ");
            s.feed("login: ");
            let mut all = s.feed(&text[..cut]);
            all.extend(s.feed(&text[cut..]));
            let kinds: String = all
                .iter()
                .map(|a| match a {
                    Action::Prompt(_) => 'P',
                    Action::Spot(_) => 'S',
                    Action::Past(..) => 'O',
                    Action::Send(_) => '!',
                })
                .collect();
            assert_eq!(kinds, "PSPPSPO", "{prompt} cut at {cut}");
        }
    }
}

/// A live-form line of the DX `dx`, made at `at`.
fn live_line(dx: &str, at: &str) -> String {
    format!("DX de W3LPL:     14025.0  {dx:<12} {:<30} {at}\r\n", "CW")
}

/// Promise: an old spot written in the live form inside the answer is not a live one; a spot up to
/// ten minutes behind the node's clock, or ahead of it by any time, still is. Over midnight too. So
/// a node whose clock is slow loses no live spot.
#[test]
fn an_old_spot_in_the_live_form_is_not_live_while_an_answer_is_due() {
    for (clock, at, live) in [
        ("24-Dec-2026 0840Z", "0840Z", true),
        ("24-Dec-2026 0840Z", "0830Z", true),
        ("24-Dec-2026 0840Z", "0829Z", false),
        ("24-Dec-2026 0840Z", "0850Z", true),
        ("24-Dec-2026 0829Z", "0840Z", true),
        ("24-Dec-2026 0740Z", "0840Z", true),
        ("24-Dec-2026 0840Z", "2039Z", true),
        ("31-Dec-2026 2310Z", "0010Z", true),
        ("24-Dec-2026 0840Z", "", true),
        ("24-Dec-2026 0840Z", "9999Z", true),
        (" 1-Jan-2027 0005Z", "2355Z", true),
        (" 1-Jan-2027 0005Z", "2354Z", false),
        ("31-Dec-2026 2355Z", "0005Z", true),
    ] {
        let prompt = format!("W9XYZ de TEST-1 {clock} dxspider >\r\n");
        let h = one(&["login: ", &prompt, &live_line("K1ABC", at)]);
        let past: &[(String, u64)] = &[("K1ABC".into(), 660)];
        assert_eq!(h.live.len(), usize::from(live), "{at:?} at {clock}");
        assert_eq!(h.past, if live { &[] } else { past }, "{at:?} at {clock}");
    }
    // An hour behind, and as far behind as it can be told from ahead.
    for (at, min) in [("0740Z", 60), ("2040Z", 720)] {
        let h = one(&["login: ", PROMPT, &live_line("K1ABC", at)]);
        assert_eq!(
            (h.live.len(), h.past),
            (0, vec![("K1ABC".into(), min * 60)])
        );
    }
    // A whole answer in that form, an hour old.
    let answer: String = (0..50)
        .map(|m| live_line(&format!("K{}AB", m % 10), &format!("07{m:02}Z")))
        .collect();
    let h = one(&["login: ", PROMPT, &answer, LIVE]);
    assert_eq!((h.live, h.past.len()), (vec!["UA9CDC".to_string()], 50));
}

/// …and nothing is held back when no answer is due, or when the node never said its own time: the
/// computer's clock, or one spot's, may be wrong.
#[test]
fn a_live_spot_is_held_back_by_nothing_else() {
    let old = live_line("K1ABC", "0740Z");
    let asks = Mutex::default();
    let h = session("n", &asks, false, &["login: ", PROMPT, &old]);
    assert_eq!((h.live.len(), h.past.len()), (1, 0), "not asked");
    let h = one(&["login: ", "W9XYZ de TEST-1 >\r\n", LIVE, &old]);
    assert_eq!((h.live.len(), h.past.len()), (2, 0), "no node clock");

    let t = Instant::now();
    let mut up = CatchUp {
        asks: &asks,
        wanted: &|| true,
        on_past: &mut |_, _| {},
        on_silent: &mut || {},
    };
    let mut a = Asking::new("m", &mut up);
    a.prompted(cluster_time("24-Dec-2026", "0840Z"), t);
    assert!(a.poll(t));
    let old = parse_dx_spot(old.trim_end()).unwrap();
    assert!(a.took_as_past(&old, t + Duration::from_secs(59)));
    assert!(!a.took_as_past(&old, t + Duration::from_secs(60)));
}

/// The spots of 3Y0J in the lists, oldest first, after an answer of `lines` (kHz, minutes ago,
/// comment) given in this order, `gap` apart.
fn answered(lines: &[(f64, i64, &str)], gap: Duration) -> Vec<String> {
    let b = RefCell::new(SpotBuffer::new(100));
    let asks = Mutex::default();
    let mut up = CatchUp {
        asks: &asks,
        wanted: &|| true,
        on_past: &mut |s, age| b.borrow_mut().push_past(s.clone(), age, |_, _| 0),
        on_silent: &mut || {},
    };
    let clock = cluster_time("24-Dec-2026", "0840Z").unwrap();
    let mut a = Asking::new("n", &mut up);
    let mut now = Instant::now();
    a.prompted(Some(clock), now);
    assert!(a.poll(now));
    for (khz, ago, comment) in lines {
        let mut s = spot("3Y0J", "DL1ABC", comment);
        s.freq_khz = *khz;
        a.line(&s, clock - ago * 60, now);
        // Really later: a list's row grows older while the answer is still coming in.
        std::thread::sleep(Duration::from_millis(2));
        now += gap;
        assert!(!a.poll(now));
    }
    a.ended(now);
    let b = b.into_inner();
    b.recent().into_iter().map(|s| s.comment).collect()
}

/// Promise: of two spots made in one minute, the newer in the node's own order is the newer in the
/// lists, whichever way round the node answers, on one row and on two.
#[test]
fn of_two_spots_of_one_minute_the_newer_in_the_nodes_order_stands() {
    let ms = Duration::from_millis(5);
    for (khz, want) in [
        (14_025.0, vec!["first", "up 2", "last"]),
        (14_030.0, vec!["first", "up 5", "up 2", "last"]),
    ] {
        let mut lines = vec![
            (14_010.0, 9, "first"),
            (khz, 3, "up 5"),
            (14_025.0, 3, "up 2"),
            (14_040.0, 1, "last"),
        ];
        assert_eq!(answered(&lines, ms), want, "oldest first");
        lines.reverse();
        assert_eq!(answered(&lines, ms), want, "newest first");
        // Spots reach a node from clocks a minute apart: one line out of step changes nothing.
        lines.insert(3, (14_015.0, 2, "early"));
        let got = answered(&lines, ms);
        assert_eq!(
            got.iter().filter(|c| *c != "early").collect::<Vec<_>>(),
            want.iter().collect::<Vec<_>>()
        );
        // Nothing shows the order: newest first, as DXSpider answers.
        let one_minute = [(14_025.0, 3, "up 2"), (khz, 3, "up 5")];
        assert_eq!(answered(&one_minute, ms).last().unwrap(), "up 2");
    }
}

/// An answer is handed over when it is whole: when no more of it came for two seconds, when all
/// the lines Nexus reads are in, or when the session ends. Never later than the minute it is due in.
#[test]
fn an_answer_is_handed_over_when_it_is_whole() {
    let t = Instant::now();
    let sec = |s: u64| t + Duration::from_secs(s);
    let clock = cluster_time("24-Dec-2026", "0840Z").unwrap();
    let s = spot("3Y0J", "DL1ABC", "");
    let given = std::cell::Cell::new(0);
    let asks = Mutex::default();
    let mut up = CatchUp {
        asks: &asks,
        wanted: &|| true,
        on_past: &mut |_, _| given.set(given.get() + 1),
        on_silent: &mut || panic!("not silent"),
    };
    let mut a = Asking::new("n", &mut up);
    a.prompted(Some(clock), t);
    assert!(a.poll(t));
    a.line(&s, clock, sec(1));
    a.poll(sec(2));
    assert_eq!(given.get(), 0, "more may come");
    a.poll(sec(3));
    assert_eq!(given.get(), 1, "two seconds without a line");
    a.line(&s, clock, sec(59));
    a.poll(sec(60));
    assert_eq!(given.get(), 2, "its time is over");
    a.line(&s, clock, sec(60));
    a.ended(sec(61));
    assert_eq!(given.get(), 2, "too late");

    let mut a = Asking::new("other", &mut up);
    a.prompted(Some(clock), t);
    assert!(a.poll(t));
    for _ in 0..LINES {
        a.line(&s, clock, t);
    }
    a.poll(t);
    assert_eq!(given.get(), 2 + LINES, "all that is read");
}

/// Of two past spots of the same age the one handed over last stands, on a clock that did not move.
#[test]
fn between_past_spots_of_one_age_the_last_handed_over_stands() {
    let t = Instant::now();
    let mut b = SpotBuffer::new(100);
    past(&mut b, t, spot("3Y0J", "W1AAA", "up 5"), 180);
    past(&mut b, t, spot("3Y0J", "W1BBB", "up 2"), 180);
    let r = b.recent();
    assert_eq!((r.len(), r[0].comment.as_str()), (1, "up 2"));
    assert_eq!(r[0].corroborators, ["W1AAA"]);
}
