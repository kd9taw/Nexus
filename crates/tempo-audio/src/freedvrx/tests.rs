use super::*;
use crate::freedv_proc::protocol::Ready;
use crate::monitor::{Playout, SpscRing};
use crate::rxtap::RxTap;

const ZERO: i64 = 1_700_000_000;

/// What the program says, one 20 ms after the other, without a program.
struct Heard {
    station: Station,
    want: Want,
    now: Instant,
    unix: i64,
    asked: u32,
    report: Report,
}

impl Heard {
    fn new() -> Self {
        let about = Ready {
            protocol: 1,
            library: (2, 0),
            callsign: true,
            speech_rate: 48_000,
            program: "0.1.0".into(),
        };
        Self {
            station: Station::default(),
            want: Want {
                listen: true,
                dial_hz: 14_236_000,
                ..Want::default()
            },
            now: Instant::now(),
            unix: ZERO,
            asked: 0,
            report: Report {
                helper: Helper::Ready,
                ready: Some(about),
                ..Report::default()
            },
        }
    }

    fn take(&mut self, what: Received) -> usize {
        let a = RxAnswer {
            asked: self.asked,
            what,
        };
        self.station
            .answer(a, &self.want, self.now, self.unix)
            .len()
    }

    /// 20 ms with speech, perhaps a call and its doubt, and the status. How much speech is played.
    fn next(&mut self, status: Status, call: Option<&str>) -> usize {
        self.now += Duration::from_millis(20);
        self.asked += 1;
        self.station.asked_since.get_or_insert(self.now);
        let mut played = self.take(Received::Speech(vec![1; 1_920]));
        if let Some(text) = call {
            let (text, uncertain) = (text.to_string(), status.call_uncertain);
            played += self.take(Received::Heard { text, uncertain });
        }
        assert_eq!(played, 0, "played before it was known whose it is");
        self.take(Received::Status(status))
    }

    fn shown(&mut self) -> FreedvNativeDto {
        self.station.look(self.now, &self.report);
        self.station.shown(&self.report)
    }

    /// The live call, whether it is sure, and what its row says: how often, and whether in doubt.
    fn call(&mut self) -> (Option<String>, bool, u32, bool) {
        let s = self.shown();
        let row = s.heard.first();
        let (times, uncertain) = row.map_or((0, false), |h| (h.times, h.uncertain));
        (s.live_call, s.live_call_sure, times, uncertain)
    }
}

const SYNC: Status = Status {
    in_sync: true,
    over_ended: false,
    mistuned: 0,
    call_uncertain: false,
    snr_db: 10.0,
    offset_hz: 5.0,
};
const DOUBT: Status = Status {
    call_uncertain: true,
    ..SYNC
};
const NONE: Status = Status {
    in_sync: false,
    snr_db: 0.0,
    offset_hz: 0.0,
    ..SYNC
};
const ENDED: Status = Status {
    over_ended: true,
    ..NONE
};

#[test]
fn only_a_station_above_the_squelch_is_played() {
    let mut h = Heard::new();
    assert_eq!(h.next(NONE, None), 0, "no station");
    assert_eq!(h.next(SYNC, None), 1);
    h.want.squelch_db = Some(12.0);
    assert_eq!(h.next(SYNC, None), 0, "10 dB is under 12");
    let s = h.shown();
    assert!(s.in_sync && !s.squelch_open);
    h.want.squelch_db = Some(10.5);
    assert_eq!(h.next(SYNC, None), 0, "it was closed");
    h.want.squelch_db = Some(9.0);
    assert_eq!(h.next(SYNC, None), 1);
    h.want.squelch_db = Some(10.5);
    assert_eq!(h.next(SYNC, None), 1, "it was open: no chatter");
    assert_eq!(h.next(NONE, None), 0, "the station has gone");
    // Speech whose own status never came: the one that did says nothing of it.
    h.want.squelch_db = None;
    h.next(SYNC, None);
    h.take(Received::Speech(vec![1; 1_920]));
    assert_eq!(h.next(SYNC, None), 1, "only its own");
    // During an over of our own answers to audio from before it still come.
    h.next(SYNC, None);
    h.want.own_tx = true;
    assert_eq!(h.next(SYNC, None), 0);
}

#[test]
fn a_call_counts_when_it_was_heard_twice_without_doubt() {
    let call = |c: &str| Some(c.to_string());
    let mut h = Heard::new();
    h.next(SYNC, Some("W1AW"));
    assert_eq!(h.call(), (call("W1AW"), false, 1, false), "heard once");
    h.next(SYNC, Some("W1AW"));
    assert_eq!(h.call(), (call("W1AW"), true, 2, false));
    // The doubt puts it back, and its going off changes nothing.
    h.next(DOUBT, None);
    assert_eq!(h.call(), (call("W1AW"), false, 1, true));
    h.next(SYNC, None);
    assert_eq!(h.call(), (call("W1AW"), false, 1, true));
    h.next(DOUBT, Some("W1AW"));
    h.next(DOUBT, Some("W1AW"));
    assert_eq!(h.call(), (call("W1AW"), false, 1, true), "never without");
    h.next(SYNC, Some("W1AW"));
    assert_eq!(h.call(), (call("W1AW"), false, 1, false));
    h.next(SYNC, Some("W1AW"));
    assert_eq!(h.call(), (call("W1AW"), true, 2, false));
    // One that comes with the doubt never counts, not even before the status that says it again.
    let mut early = Heard::new();
    early.next(SYNC, None);
    for _ in 0..2 {
        let text = "W1AW".to_string();
        early.take(Received::Heard {
            text,
            uncertain: true,
        });
    }
    assert_eq!(early.call(), (call("W1AW"), false, 1, true));
    // Another one takes its place at once, and starts from the beginning.
    h.next(SYNC, Some("K2ABC"));
    assert_eq!(h.call(), (call("K2ABC"), false, 1, false));
    // It goes with the station, not with the end of the over.
    h.next(NONE, None);
    assert_eq!(h.call().0, None);
    let rows = h.shown().heard;
    let rows: Vec<_> = rows.iter().map(|r| (r.call.as_str(), r.times)).collect();
    assert_eq!(rows, [("K2ABC", 1), ("W1AW", 2)], "newest first");
    // A new over: the call shown starts again, but the list knows it from before.
    h.next(SYNC, Some("W1AW"));
    assert_eq!(h.call(), (call("W1AW"), false, 2, false));
    // And one that the noise makes up is not left standing.
    h.next(NONE, Some("X0X"));
    assert_eq!(h.call().0, None);
}

/// It says that the radio may be tuned wrong: only after 15 s in sync without a break and without a call.
#[test]
fn a_call_is_overdue_after_15_s_in_sync_without_one() {
    let late = |h: &mut Heard, ms: usize| {
        for _ in 0..ms / 20 {
            h.next(SYNC, None);
        }
        h.shown().call_overdue
    };
    let mut h = Heard::new();
    assert!(!late(&mut h, 14_980));
    assert!(late(&mut h, 20));
    assert!(late(&mut h, 60_000), "it stays");
    // A break in the sync, the call, the dial or another radio, a program that is silent.
    h.next(NONE, None);
    assert!(!h.shown().call_overdue);
    assert!(!late(&mut h, 14_980), "it counts from the break");
    assert!(late(&mut h, 20));
    h.next(SYNC, Some("W1AW"));
    assert!(!h.shown().call_overdue);
    assert!(!late(&mut h, 60_000), "the call was heard");
    h.next(NONE, None);
    assert!(late(&mut h, 15_000));
    h.station.forget();
    assert!(!h.shown().call_overdue && !late(&mut h, 14_980));
    assert!(late(&mut h, 20));
    h.now += SILENT;
    assert!(!h.shown().call_overdue && !late(&mut h, 14_980));
    // A program that hears no calls: none can be overdue.
    h.report.ready.as_mut().unwrap().callsign = false;
    assert!(!late(&mut h, 60_000));
}

#[test]
fn the_heard_list_is_short_and_says_where() {
    let mut h = Heard::new();
    for n in 0..60 {
        h.next(SYNC, Some(&format!("W{n}AW")));
    }
    h.want.dial_hz = 7_177_000;
    let louder = Status {
        snr_db: 90.0,
        ..SYNC
    };
    h.next(louder, None);
    h.next(SYNC, Some("W59AW"));
    let heard = h.shown().heard;
    assert_eq!(heard.len(), HEARD_CAP);
    assert_eq!(heard[0].call, "W59AW");
    assert!(heard[0].snr_db > 10.5, "the best: {}", heard[0].snr_db);
    assert_eq!(heard[0].frequency_hz, Some(7_177_000));
    assert_eq!(heard[1].frequency_hz, Some(14_236_000));
    assert_eq!(heard[0].last_unix, ZERO);
}

#[test]
fn the_end_of_an_over_names_only_a_sure_call() {
    let mut h = Heard::new();
    for (calls, name) in [(1, None), (2, Some("W1AW".to_string()))] {
        h.unix += 60;
        for _ in 0..calls {
            h.next(SYNC, Some("W1AW"));
        }
        h.next(NONE, None);
        let s = h.shown();
        assert!(!s.in_sync, "at once, not when the end is said");
        h.next(ENDED, None);
        h.next(NONE, None);
        let s = h.shown();
        assert_eq!((s.over_ended_unix, s.over_ended_call), (Some(h.unix), name));
    }
    // An over whose end is not heard is not the end of the one before.
    h.unix += 60;
    h.next(SYNC, None);
    h.next(NONE, None);
    assert_eq!(h.shown().over_ended_unix, Some(h.unix - 60));
}

/// After a second without an answer nothing is known, whatever was said last, and it says so.
#[test]
fn one_that_does_not_answer_is_said_to_and_shows_no_station() {
    let mut h = Heard::new();
    h.next(SYNC, Some("W1AW"));
    h.station.asked_since = Some(h.now);
    h.now += Duration::from_millis(990);
    assert!(h.shown().in_sync, "not yet");
    h.now += Duration::from_millis(20);
    let s = h.shown();
    assert_eq!(s.helper, FreedvHelper::NotAnswering);
    assert_eq!((s.in_sync, s.live_call, s.snr_db), (false, None, None));
    assert_eq!(h.shown().helper, FreedvHelper::NotAnswering, "and stays");
    h.next(SYNC, None);
    let s = h.shown();
    assert_eq!((s.helper, s.in_sync), (FreedvHelper::Ready, true));
    // Nothing was asked: the radio's audio has stopped, not the program.
    h.now += Duration::from_millis(1_010);
    let s = h.shown();
    assert_eq!((s.helper, s.in_sync), (FreedvHelper::Ready, false));
}

#[test]
fn a_program_that_is_down_is_shown_with_its_words_and_no_station() {
    let mut h = Heard::new();
    for (helper, attempt, shown, tries) in [
        (Helper::Starting, 1, FreedvHelper::Starting, None),
        (Helper::Restarting, 2, FreedvHelper::Restarting, Some(2)),
        (Helper::GaveUp, 3, FreedvHelper::GaveUp, Some(3)),
        (Helper::GaveUp, 0, FreedvHelper::GaveUp, None),
        (Helper::Absent, 0, FreedvHelper::Absent, None),
    ] {
        h.report.helper = Helper::Ready;
        h.next(SYNC, Some("W1AW"));
        assert!(h.shown().in_sync);
        h.report = Report {
            helper,
            attempt,
            retry_in_secs: (helper == Helper::Restarting).then_some(5),
            last_words: "It ended.".into(),
            ..Report::default()
        };
        let s = h.shown();
        assert_eq!((s.helper, s.attempt), (shown, tries));
        assert_eq!((s.in_sync, s.live_call), (false, None), "{helper:?}");
        let words = matches!(helper, Helper::Restarting | Helper::GaveUp);
        assert_eq!(s.last_words.is_some(), words, "{helper:?}");
        assert_eq!(s.retry_in_secs.is_some(), helper == Helper::Restarting);
        assert!(s.callsigns, "what it said of itself stays");
        assert_eq!(s.heard.len(), 1, "the list stays");
    }
}

#[test]
fn a_computer_that_does_not_keep_up_is_said_for_a_minute() {
    let mut h = Heard::new();
    for (lost, gaps) in [(0, 0), (3, 1), (3, 1), (9, 2), (0, 2), (1, 3)] {
        h.report.lost = [lost, 0];
        assert_eq!(h.shown().gaps_last_minute, gaps, "{lost}");
    }
    h.now += Duration::from_secs(61);
    assert_eq!(h.shown().gaps_last_minute, 0);
}

/// All of Nexus that these files name, and no call that could put anything on the air.
#[test]
fn it_uses_nothing_that_could_key_a_radio() {
    let code = |source: &str| -> String {
        let source = source.split("#[cfg(test)]").next().unwrap();
        let lines = source.lines().map(str::trim);
        lines
            .filter(|l| !l.starts_with("//"))
            .collect::<Vec<_>>()
            .join(" ")
    };
    let used = |source: &str| {
        let code = code(source);
        let mut all: Vec<String> = ["crate::", "tempo_", "super::"]
            .iter()
            .flat_map(|root| code.match_indices(*root))
            .map(|(at, _)| {
                let end = |c: char| !(c.is_alphanumeric() || "_:".contains(c));
                code[at..].split(end).next().unwrap().to_string()
            })
            .collect();
        all.sort_unstable();
        all.dedup();
        all
    };
    let mine = include_str!("../freedvrx.rs");
    let link = include_str!("../../../tempo-app/src/freedv_native.rs");
    let expected = [
        "crate::capture_resample::CaptureResampler",
        "crate::freedv_proc::",
        "crate::monitor::MonitorFeed",
        "crate::receive_audio::",
        "tempo_app::freedv_native::",
    ];
    assert_eq!(used(mine), expected);
    assert!(used(link).is_empty(), "{:?}", used(link));
    // The program's own calls for an over, and the ways to a radio or a log.
    let bad = [
        "tx_begin",
        "tx_speech",
        "tx_end",
        "take_to_send",
        ".play(",
        "ptt",
        "engine",
        "log",
        "applog",
        "println",
    ];
    let mut mine = code(mine).to_lowercase();
    // This thread's own `play`, into the monitor.
    assert_eq!(mine.matches("self.play(").count(), 1);
    mine = mine.replace("self.play(", "");
    for source in [mine, code(link).to_lowercase()] {
        for word in bad {
            assert!(!source.contains(word), "{word}");
        }
    }
    let one = "// crate::monitor::MonitorFeed\nuse crate::rig::Rig;\nfn f() { r.ptt(true) }";
    assert_eq!(used(one), ["crate::rig::Rig"], "or this sees nothing");
}

/// The monitor as the sound device sees it, and a radio that plays `BAND` through a sound card.
struct Speaker {
    card: SpscRing,
    feed: MonitorFeed,
    playout: Playout,
}

/// The sound card's own monitor plays this while the radio's sound is in the speaker. No 16-bit sample
/// of speech has this value.
const BAND: f32 = 0.1;
const TICK: Duration = Duration::from_millis(20);
const CARD_RATE: u32 = 48_000;
const CARD_TICK: usize = 960;

impl Speaker {
    fn new() -> Self {
        let on = Arc::new(AtomicBool::new(true));
        Self {
            card: SpscRing::new(4_096),
            feed: MonitorFeed::new(CARD_RATE, on, Arc::default()),
            playout: Playout::new(CARD_RATE, CARD_RATE),
        }
    }

    /// 20 ms of what is heard.
    fn heard(&mut self) -> Vec<f32> {
        self.card.push_slice(&[BAND; CARD_TICK]);
        let mut out = Vec::new();
        self.playout
            .fill(&self.card, &self.feed, CARD_TICK, |s| out.push(s));
        out
    }
}

fn is_band(sound: &[f32]) -> bool {
    sound.iter().all(|s| *s == BAND)
}

fn is_silent(sound: &[f32]) -> bool {
    sound.iter().all(|s| *s == 0.0)
}

fn engine() -> tempo_app::engine::Engine {
    let mut e = tempo_app::engine::Engine::with_settings(Default::default());
    e.set_operating_mode("phone", false);
    e.set_frequency(14.236, "20m", "USB");
    e.freedv_link().provide(true);
    e
}

/// While the receive thread writes to the speaker, or hangs there, the radio loop goes on.
#[test]
fn the_radio_loop_never_waits_for_the_receiver() {
    let mut e = engine();
    let link = e.freedv_link();
    let tap = RxTap::new();
    let s = Speaker::new();
    let absent: fn() -> FreedvProc =
        || FreedvProc::start_program("/no such folder/nexus-radev2".into(), true);
    let mut rx = FreedvRx::with(link.clone(), tap.freedv_audio(), absent);
    e.select_freedv(true);
    let speaker = rx.speaker.clone();
    let hangs = speaker.lock().unwrap();
    let (done, wait) = std::sync::mpsc::channel();
    let feed = s.feed.clone();
    let start = Instant::now();
    let looped = std::thread::spawn(move || {
        for _ in 0..1_000 {
            rx.tick(Some(feed.clone()), true);
        }
        let _ = done.send(start.elapsed());
        rx
    });
    let took = wait.recv_timeout(Duration::from_secs(20));
    drop(hangs);
    drop(looped.join().unwrap());
    let took = took.expect("the radio loop waited for the receiver");
    assert!(took < Duration::from_secs(5), "{took:?} for 1,000 ticks");
}

/// The Flex or a TCI session lets go first, and gets it back only when nothing more comes.
#[test]
fn the_speaker_has_one_source_at_a_time() {
    let mut e = engine();
    let link = e.freedv_link();
    let s = Speaker::new();
    let other = Speaker::new();
    let mut rx = FreedvRx::with(link, RxTap::new().freedv_audio(), || unreachable!());
    // No thread is wanted here: only who has the speaker.
    rx.thread = Some(std::thread::spawn(|| {
        std::thread::sleep(Duration::from_secs(5));
    }));
    rx.tick(Some(s.feed.clone()), true);
    assert!(!rx.has_speaker() && !s.feed.is_active(), "FreeDV is off");
    e.select_freedv(true);
    assert!(rx.has_speaker(), "nobody else may take it from here on");
    rx.tick(Some(s.feed.clone()), false);
    assert!(rx.held.is_none(), "another source still has it");
    rx.tick(Some(s.feed.clone()), true);
    assert!(s.feed.is_active() && rx.speaker.lock().unwrap().is_some());
    // The other source switched it off on its way out.
    s.feed.set_active(false);
    rx.tick(Some(s.feed.clone()), true);
    assert!(s.feed.is_active());
    // The sound device was opened again, with another monitor.
    rx.tick(Some(other.feed.clone()), true);
    assert!(!s.feed.is_active());
    rx.tick(Some(other.feed.clone()), true);
    assert!(other.feed.is_active());
    // It is being written to: it stays FreeDV's until that is over.
    e.set_freedv_hear_band(true);
    let speaker = rx.speaker.clone();
    let writing = speaker.lock().unwrap();
    rx.tick(None, true);
    assert!(rx.has_speaker());
    drop(writing);
    rx.tick(None, true);
    assert!(!rx.has_speaker() && !other.feed.is_active());
    assert!(speaker.lock().unwrap().is_none());
}

/// Given up, FreeDV lets go of the speaker by itself and the sound card's own sound is heard; started
/// again, it takes the speaker back.
#[test]
fn the_plain_sound_comes_back_when_the_program_has_given_up() {
    let mut e = engine();
    let link = e.freedv_link();
    let mut s = Speaker::new();
    let mut rx = FreedvRx::with(link.clone(), RxTap::new().freedv_audio(), || unreachable!());
    rx.thread = Some(std::thread::spawn(|| {
        std::thread::sleep(Duration::from_secs(5));
    }));
    e.select_freedv(true);
    let mut now = |helper| {
        link.show(FreedvNativeDto {
            helper,
            ..Default::default()
        });
        for _ in 0..3 {
            rx.tick(Some(s.feed.clone()), true);
        }
        s.heard();
        s.heard()
    };
    assert!(is_silent(&now(FreedvHelper::Restarting)));
    assert!(is_band(&now(FreedvHelper::GaveUp)), "the band again");
    assert!(is_silent(&now(FreedvHelper::Starting)), "started again");
}

/// The receiver with a program that is ready, and a monitor at `rate`.
fn receiver(rate: u32) -> (Receiver, MonitorFeed) {
    let feed = MonitorFeed::new(rate, Arc::new(AtomicBool::new(true)), Arc::default());
    feed.set_active(true);
    let speaker = Arc::new(Mutex::new(Some(feed.clone())));
    let proc = crate::freedv_proc::tests::answers::ready_program();
    let audio = RxTap::new().freedv_audio();
    let rx = Receiver::new(proc, engine().freedv_link(), audio, speaker);
    (rx, feed)
}

/// Speech keeps its sibilants: it is not cut where the decoders' audio is.
#[test]
fn the_voice_is_played_at_its_full_width() {
    let (mut rx, feed) = receiver(44_100);
    let tone = |n: usize| (n as f32 * std::f32::consts::TAU * 8_000.0 / 48_000.0).sin();
    let voice: Vec<i16> = (0..9_600).map(|n| (tone(n) * 16_384.0) as i16).collect();
    rx.play(&voice);
    let mut s = Speaker::new();
    (s.playout, s.feed) = (Playout::new(44_100, 44_100), feed);
    let mut heard = Vec::new();
    for _ in 0..8 {
        heard.extend(s.heard());
    }
    let loudest = heard.iter().fold(0f32, |m, x| m.max(x.abs()));
    assert!(loudest > 0.4, "8 kHz comes out at {loudest}");
}

#[test]
fn nothing_is_kept_for_a_speaker_that_is_off_or_muted() {
    let (on, mute) = (
        Arc::new(AtomicBool::new(true)),
        Arc::new(AtomicBool::new(false)),
    );
    let (mut rx, _) = receiver(48_000);
    let feed = MonitorFeed::new(48_000, on.clone(), mute.clone());
    feed.set_active(true);
    *rx.speaker.lock().unwrap() = Some(feed.clone());
    for (is_on, is_mute, kept) in [(false, false, 0), (true, true, 0), (true, false, 1_920)] {
        on.store(is_on, Ordering::Relaxed);
        mute.store(is_mute, Ordering::Relaxed);
        rx.play(&[8_000; 1_920]);
        assert_eq!(feed.queued(), kept, "on {is_on}, muted {is_mute}");
    }
}

/// Tuned away, the station before is not heard to its end.
#[test]
fn a_voice_on_its_way_to_the_speaker_goes_with_its_station() {
    for tuned in [false, true] {
        let (mut rx, feed) = receiver(CARD_RATE);
        let mut s = Speaker::new();
        s.feed = feed;
        rx.play(&[16_384; 9_600]);
        if tuned {
            rx.forget();
        }
        let heard: Vec<f32> = (0..5).flat_map(|_| s.heard()).collect();
        assert_eq!(heard.contains(&0.5), !tuned, "tuned {tuned}");
    }
}

/// Noise with this level on the RX Level meter.
fn noise(meter: f32, samples: usize) -> Vec<f32> {
    let mut x = 0x9E37_79B9u32;
    let mut next = || {
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        x as f32 / u32::MAX as f32 * 2.0 - 1.0
    };
    let size = 10f32.powf((meter - METER_DB) / 20.0) * 3f32.sqrt();
    (0..samples).map(|_| next() * size).collect()
}

/// What the program gets of this, as the RX Level meter would read each piece.
fn raised(boost: &mut Boost, sound: &[f32]) -> Vec<f32> {
    let level = |piece: &[f32]| {
        let piece: Vec<f32> = boost.raise(piece).iter().map(|s| f32::from(*s)).collect();
        dbfs(power(&piece) / 32_768f32.powi(2)) + METER_DB
    };
    sound.chunks(PIECE).map(level).collect()
}

#[test]
fn quiet_audio_is_raised_for_the_program_and_loud_audio_is_as_it_was() {
    let second = RADIO_RATE as usize;
    for meter in [24.0, 30.0, 45.0, 60.0, 75.0] {
        let mut boost = Boost { db: MOST_DB };
        let levels = raised(&mut boost, &noise(meter, 6 * second));
        let last = &levels[250..];
        let (low, high) = last
            .iter()
            .fold((99f32, 0f32), |(l, h), x| (l.min(*x), h.max(*x)));
        // The program raises 20 dB itself: from 45 on it has all it needs.
        assert!(low > 60.0, "{meter} dB: {low}");
        assert!(high < 77.0, "{meter} dB: {high}");
        // It stands still on noise: the pieces differ no more than they did.
        assert!(high - low < 4.0, "{meter} dB: {low} to {high}");
    }
    let mut boost = Boost { db: MOST_DB };
    let loud = noise(80.0, 10 * second);
    raised(&mut boost, &loud);
    let as_before: Vec<i16> = loud[..PIECE]
        .iter()
        .map(|s| (s * 32_767.0) as i16)
        .collect();
    assert_eq!(boost.raise(&loud[..PIECE]), as_before);
}

/// 30 dB up at once, as loud as a sound card gives it: nothing is cut off, and it is soon in place.
/// 30 dB down: it never gets as quiet as where the program's own 20 dB do not reach.
#[test]
fn a_strong_station_after_a_weak_one_is_not_cut_off_nor_the_other_way_round() {
    let second = RADIO_RATE as usize;
    let mut boost = Boost { db: MOST_DB };
    raised(&mut boost, &noise(50.0, 5 * second));
    let strong = noise(80.0, second);
    let peak = strong.iter().fold(0f32, |m, s| m.max(s.abs()));
    let top = |boost: &mut Boost, piece: &[f32]| {
        let piece = boost.raise(piece);
        piece.iter().filter(|s| s.unsigned_abs() >= 32_767).count()
    };
    assert!(peak < 1.0);
    for piece in strong.chunks(PIECE) {
        // The loudest sample of a piece may just reach full scale: one, and not a flat top.
        assert!(top(&mut boost, piece) <= 1);
    }
    assert!(boost.db < 0.5, "{}", boost.db);
    let levels = raised(&mut boost, &noise(50.0, 5 * second));
    let low = levels.iter().fold(99f32, |m, l| m.min(*l));
    assert!(low > 45.0, "{low}");
    assert!(levels[200] > 65.0, "after four seconds: {}", levels[200]);
}

/// Neither a pause of 0.3 s nor a crash of static moves the gain by much: the program's own 20 dB cover it.
#[test]
fn the_gain_does_not_pump() {
    let mut boost = Boost { db: MOST_DB };
    raised(&mut boost, &noise(50.0, 40_000));
    let steady = boost.db;
    raised(&mut boost, &noise(20.0, 2_400));
    assert!(boost.db - steady < 8.0, "{steady}, then {}", boost.db);
    raised(&mut boost, &noise(50.0, 40_000));
    raised(&mut boost, &noise(85.0, 320));
    assert!(steady - boost.db < 8.0, "{steady}, then {}", boost.db);
}

/// The raised audio is the program's alone: with FreeDV on, every other listener has the same samples
/// and the same meter to the last bit.
#[test]
fn nobody_else_hears_the_raised_audio() {
    use crate::rxdsp::RxDsp;
    use tempo_app::engine::{MeterFeed, SpectrumFeed};
    let sound = noise(30.0, 96_000);
    let heard = |freedv: bool| {
        let tap = RxTap::new();
        let ring = Arc::new(SpscRing::new(8_192));
        tap.publish_card(ring.clone(), CARD_RATE);
        let (mut rx, _) = receiver(CARD_RATE);
        rx.audio = tap.freedv_audio();
        let others = [tap.receive_audio(), tap.tci_audio()];
        let others = others.map(|f| f.subscribe(f.source().unwrap()).unwrap());
        let (mut dsp, spectrum, meters) =
            (RxDsp::new(), SpectrumFeed::default(), MeterFeed::default());
        let mut bits = Vec::new();
        for tick in sound.chunks(CARD_TICK) {
            ring.push_slice(tick);
            dsp.tick(&tap, &spectrum, &meters);
            for (n, other) in others.iter().enumerate() {
                while let Ok(Some(block)) = other.read(Instant::now()) {
                    bits.extend(block.samples.iter().map(|s| (n, s.to_bits())));
                }
            }
            bits.push((9, meters.rx_level().to_bits()));
            if freedv {
                rx.hear(Instant::now());
            }
        }
        (bits, rx.tally.audio[0].1)
    };
    let (without, none) = heard(false);
    let (with, pieces) = heard(true);
    assert!(none == 0 && pieces > 80, "FreeDV heard {pieces} pieces");
    assert!(with == without, "another listener's audio has changed");
    let first: Vec<u32> = sound[CARD_TICK..CARD_TICK * 2]
        .iter()
        .map(|s| s.to_bits())
        .collect();
    let remote = without.iter().filter(|(n, _)| *n == 0).map(|(_, s)| *s);
    assert!(
        remote.take(CARD_TICK).eq(first),
        "nor is it what the card gave"
    );
}

/// A report of a choppy voice is answered from the diagnostic file: at most a line a minute, and none
/// when there is nothing to say.
#[test]
fn what_was_lost_is_written_down_once_a_minute_with_the_receive_level() {
    let (mut rx, feed) = receiver(CARD_RATE);
    let mut s = Speaker::new();
    s.feed = feed;
    let source = crate::receive_audio::ReceiveSource {
        epoch: 1,
        rate: CARD_RATE,
    };
    rx.audio.replace_source(Some(source));
    let _reader = rx.audio.subscribe(source).unwrap();
    let mut report = rx.proc.report();
    let start = Instant::now();
    rx.audio.publish(source, start, &[0.0; CARD_TICK]);
    let mut lines = Vec::new();
    // By tenths of a second, with a station in the second minute, the third and the fourth.
    for tenth in 0..3_600u32 {
        let now = start + Duration::from_millis(100) * tenth;
        let station = (601..2_400).contains(&tenth);
        (rx.station.in_sync, rx.station.squelch_open) = (station, station);
        rx.tally.piece(&noise(31.0, PIECE), station, 39.0);
        if tenth == 700 {
            report.lost[0] += 3;
            // 120 ms at once: more than the feed takes.
            rx.audio.publish(source, now, &[0.0; 5_760]);
        }
        // Voice that ends in the middle of a station, and one that ends with it.
        if tenth == 1_300 || tenth == 2_398 {
            rx.play(&[8_000; 9_600]);
        }
        for _ in 0..5 {
            s.heard();
        }
        // The band as it is for a moment: the speaker comes back with what it has counted before.
        let away = (tenth == 2_000).then(|| rx.speaker.lock().unwrap().take());
        rx.count(&report);
        if let Some(feed) = away {
            *rx.speaker.lock().unwrap() = feed;
        }
        lines.extend(rx.tally.line(now).map(|l| (tenth, l)));
    }
    let what = |lost: u32, thrown: u32, dry: u32| {
        format!(
            "last minute, a station heard: receive level 31 dB, raised by up to 39 dB; receive audio \
             lost before the program {lost} ms, in it {thrown} ms; speaker ran empty {dry} times, \
             skipped 0 ms"
        )
    };
    let expected = [
        (1_200, what(120, 60, 0)),
        (1_800, what(0, 0, 1)),
        (2_400, what(0, 0, 0)),
    ];
    assert_eq!(lines, expected);
    // Something lost and nobody there is said as well.
    rx.tally.lost += PIECE_TIME;
    let line = rx.tally.line(start + Duration::from_secs(420)).unwrap();
    assert!(line.starts_with("last minute, no station: "), "{line}");
}

/// The radio's audio and the speaker count for as long as Nexus runs. What was lost while RADEV2 was on
/// earlier is not said again when it is picked again, and what is lost from then on is.
#[test]
fn a_second_stay_counts_only_what_it_lost_itself() {
    let (first, feed) = receiver(CARD_RATE);
    let mut s = Speaker::new();
    s.feed = feed.clone();
    let source = crate::receive_audio::ReceiveSource {
        epoch: 1,
        rate: CARD_RATE,
    };
    first.audio.replace_source(Some(source));
    let _reader = first.audio.subscribe(source).unwrap();
    let now = Instant::now();
    first.audio.publish(source, now, &[0.0; CARD_TICK]);
    // 120 ms of the radio's audio, more voice than fits, and a speaker that runs dry.
    let lose = |s: &mut Speaker| {
        first.audio.publish(source, now, &[0.0; 5_760]);
        feed.push(&vec![0.1; 48_000]);
        while feed.queued() > 0 {
            s.heard();
        }
        s.heard();
    };
    lose(&mut s);
    let before = feed.lapses();
    assert!(before.0 > 0 && before.1 > 0, "{before:?}");

    // The speaker comes a moment after the receiver.
    let proc = crate::freedv_proc::tests::answers::ready_program();
    let speaker = Arc::default();
    let link = engine().freedv_link();
    let mut rx = Receiver::new(proc, link, first.audio.clone(), Arc::clone(&speaker));
    let report = rx.proc.report();
    (rx.station.in_sync, rx.station.squelch_open) = (true, true);
    rx.count(&report);
    *speaker.lock().unwrap() = Some(feed.clone());
    rx.count(&report);
    let counted = |rx: &Receiver| (rx.tally.lost, rx.tally.dry, rx.tally.skipped);
    assert_eq!(counted(&rx), (Duration::ZERO, 0, Duration::ZERO));

    lose(&mut s);
    rx.count(&report);
    let after = feed.lapses();
    let skipped = Duration::from_secs((after.1 - before.1).into()) / CARD_RATE;
    let own = (Duration::from_millis(120), after.0 - before.0, skipped);
    assert_eq!(counted(&rx), own);
}

/// A program that is 4 s behind takes no more, and what it does not take is counted.
#[test]
fn audio_that_the_program_refuses_counts_as_lost() {
    let (mut rx, _) = receiver(CARD_RATE);
    let tap = RxTap::new();
    tap.publish_card(Arc::new(SpscRing::new(64)), RADIO_RATE);
    rx.audio = tap.freedv_audio();
    let card = tap.current().unwrap();
    rx.hear(Instant::now());
    for _ in 0..=205 {
        tap.publish_audio(&card, &[0.01; PIECE]);
        rx.hear(Instant::now());
    }
    assert_eq!(rx.tally.lost, PIECE_TIME * 5);
    assert!(rx.reset, "it goes on with a station that has a hole");
}

/// Audio that was lost before the receiver is as much silence for the program, handed over in small steps,
/// and the station stays. After more than a second of it the station is looked for afresh.
#[test]
fn lost_audio_is_silence_of_the_same_length_for_the_program() {
    for (lost, made_up) in [(0, true), (1, true), (3, true), (50, true), (51, false)] {
        let (mut rx, _) = receiver(CARD_RATE);
        let source = crate::receive_audio::ReceiveSource {
            epoch: 1,
            rate: RADIO_RATE,
        };
        rx.audio.replace_source(Some(source));
        let now = Instant::now();
        rx.hear(now);
        rx.audio.publish(source, now, &[0.01; PIECE]);
        rx.audio.publish(source, now, &[0.01; PIECE]);
        rx.hear(now);
        assert_eq!(
            rx.tally.audio[0].1, 1,
            "the second one: the first is nobody's"
        );
        (rx.station.in_sync, rx.station.squelch_open) = (true, true);
        // The receiver stands still: the feed keeps ten of these.
        for _ in 0..10 + lost {
            rx.audio.publish(source, now, &[0.01; PIECE]);
        }
        let given = |rx: &Receiver| rx.tally.audio[0].1 + rx.tally.audio[1].1;
        for _ in 0..20 {
            let before = given(&rx);
            rx.hear(now);
            assert!(given(&rx) - before <= 5, "too much at once");
        }
        assert_eq!(rx.audio.lost(), PIECE_TIME * lost);
        let silence = if made_up { lost } else { 0 };
        assert_eq!(given(&rx), 1 + silence + 10, "{lost} lost");
        assert_eq!(rx.station.in_sync, made_up, "{lost} lost");
    }
}

/// A Flex's own audio reaches the receiver, its samples and not only that it is there.
#[test]
fn a_flex_is_heard() {
    let tap = RxTap::new();
    let sound = [0.25f32; 240];
    tap.publish_dax(12_000, Some(&sound));
    let feed = tap.freedv_audio();
    let reader = feed.subscribe(feed.source().unwrap()).unwrap();
    // The first one after a reader has come only starts the copy.
    for _ in 0..2 {
        tap.publish_dax(12_000, Some(&sound));
    }
    let block = reader.read(Instant::now()).unwrap().expect("no audio");
    assert_eq!(*block.samples, sound);
}

mod rec;

#[cfg(target_os = "linux")]
mod real;
