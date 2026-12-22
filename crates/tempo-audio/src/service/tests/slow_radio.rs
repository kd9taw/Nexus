//! A radio slow to answer over CAT, under the overs that ride the PTT hold: the Remote microphone
//! here, the computer microphone in `pc_mic.rs` and a TCI program's over in `tci_server.rs`, on the
//! same slow rigctld ([`SlowRadio`]).
//!
//! What is held here:
//!
//! - The hold taken at the key (the lead-in, the look-ahead and the tail: 350 ms) is counted from
//!   the moment the key goes out. CAT work earlier in the same tick is not taken off it, and it is
//!   not a millisecond longer.
//! - A radio that answers late, or never, delays no stop: Stop TX, the release, a lost connection,
//!   the watchdog and TX Off each end the over on the next tick.
//! - An over the station's own stall ended says so, and says it was the radio only when it was.
//!
//! The loop runs on the test's clock, and a late answer moves that clock on inside the tick
//! (`RadioLoop::tick_ms`) by exactly how late it is: nothing here depends on how fast the machine
//! is. Where the loop times the wait itself (whose stall it was), the answer is late for real too.

use super::*;
use std::sync::atomic::{AtomicU64, Ordering::SeqCst};

/// When a scene is pressed, ms: far past the real time its set-up takes, since the engine judges
/// the held PTT on the real clock too on a change of dial.
pub(super) const START: f64 = 20_000.0;

/// What the scene does every 20 ms while an answer is late, given how far into the wait it is.
pub(super) type Meanwhile = Box<dyn FnMut(u64) + Send>;

/// How a late answer is late: on the test's clock (the loop's `tick_ms`), for real, or both.
pub(super) enum Late {
    OnClock(Arc<AtomicU64>, u64),
    ForReal(u64),
    Both(Arc<AtomicU64>, u64),
    Never,
}

/// A rigctld that answers every line at once, but the first one starting with `slow` as
/// `late` says.
pub(super) struct SlowRadio {
    pub(super) addr: String,
    /// Every line, with how far into its tick it came on the test's clock.
    pub(super) log: Arc<Mutex<Vec<(u64, String)>>>,
    /// The late answer has gone out.
    pub(super) answered: Arc<Mutex<bool>>,
}

impl SlowRadio {
    pub(super) fn new(
        dial: &'static str,
        slow: &'static str,
        late: Late,
        mut meanwhile: Meanwhile,
    ) -> Self {
        use std::io::{BufRead, BufReader, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = format!("127.0.0.1:{}", listener.local_addr().unwrap().port());
        let log = Arc::new(Mutex::new(Vec::new()));
        let answered = Arc::new(Mutex::new(false));
        let (log2, answered2) = (Arc::clone(&log), Arc::clone(&answered));
        std::thread::spawn(move || {
            let mut armed = true;
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { break };
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut line = String::new();
                loop {
                    line.clear();
                    match reader.read_line(&mut line) {
                        Ok(0) | Err(_) => break,
                        Ok(_) => {}
                    }
                    let l = line.trim().to_string();
                    let came = match &late {
                        Late::OnClock(tick, _) | Late::Both(tick, _) => tick.load(SeqCst),
                        _ => 0,
                    };
                    log2.lock().unwrap().push((came, l.clone()));
                    if armed && l.starts_with(slow) {
                        armed = false;
                        match &late {
                            Late::OnClock(tick, ms) | Late::Both(tick, ms) => {
                                if matches!(late, Late::Both(..)) {
                                    std::thread::sleep(Duration::from_millis(*ms));
                                }
                                for k in 1..=ms / 10 {
                                    tick.fetch_add(10, SeqCst);
                                    if k % 2 == 0 {
                                        meanwhile(k * 10);
                                    }
                                }
                            }
                            Late::ForReal(ms) => {
                                meanwhile(0);
                                std::thread::sleep(Duration::from_millis(*ms));
                            }
                            Late::Never => {
                                meanwhile(0);
                                continue;
                            }
                        }
                        *answered2.lock().unwrap() = true;
                    }
                    let reply = match l.as_str() {
                        "f" => dial,
                        "m" => "USB\n2400\n",
                        "t" => "0\n",
                        _ => "RPRT 0\n",
                    };
                    if stream.write_all(reply.as_bytes()).is_err() {
                        break;
                    }
                }
            }
        });
        Self {
            addr,
            log,
            answered,
        }
    }

    /// The key lines the radio was sent, in order.
    pub(super) fn keys(&self) -> Vec<String> {
        let log = self.log.lock().unwrap();
        log.iter()
            .filter(|(_, l)| l.starts_with("T "))
            .map(|(_, l)| l.clone())
            .collect()
    }
}

/// The scenes a key is tried in: the line answered late, by how much, and how much of that comes
/// before the key goes out. CONTROL: 300 ms before the key always played. (Past about 400 ms the
/// audio said meanwhile is more than an over may run behind, and the over still ends:
/// [`a_longer_wait_before_the_key_still_ends_the_over_and_says_why`].)
pub(super) const fn waits(before_the_key: &'static str) -> [(&'static str, u64, u64); 4] {
    [
        (before_the_key, 300, 300),
        (before_the_key, 310, 310),
        (before_the_key, 360, 360),
        ("T 1", 250, 0),
    ]
}

/// ⛔ The hold a key took in the tick at `t`, with `before` ms of CAT work ahead of the key: 350 ms
/// from the key, to the millisecond. It used to run from the start of the tick.
pub(super) fn assert_350_from_the_key(what: &str, t: f64, before: u64, hold: Option<f64>) {
    let from_the_key = hold.expect("the key took no hold") - t - before as f64;
    assert!(
        (from_the_key - 350.0).abs() < 1.0,
        "{what}, {before} ms of CAT work before the key: the hold runs {from_the_key:.1} ms from it"
    );
}

/// The page: its held PTT and its microphone, a hold and a 20 ms frame for every 20 ms since the
/// press, up to the moment [`Page::send`] is given.
struct Page {
    hold: tempo_app::remote_control::ptt_hold::PttHold,
    feed: tempo_app::mic::MicFeed,
    origin: Instant,
    /// When the tick under way began, ms.
    tick: f64,
    sent: u64,
    talking: bool,
}

impl Page {
    fn send(&mut self, into_the_tick: u64) {
        let now = self.tick + into_the_tick as f64;
        while START + (20 * self.sent) as f64 <= now {
            let at = START + (20 * self.sent) as f64;
            let arrived = self.origin + Duration::from_secs_f64(at / 1000.0);
            self.hold.hold(MIC_PRESS, arrived);
            if self.talking {
                let _ = self.feed.push(tempo_app::mic::MicFrame {
                    seq: self.sent + 1,
                    media: MIC.samples(20) * self.sent,
                    arrived,
                    samples: vec![0.5; MIC.samples(20) as usize],
                });
            }
            self.sent += 1;
        }
    }
}

/// A Remote station in Phone on 20 m, its page about to press PTT and talk, on a rig `late` ms late
/// to answer `slow`, with nothing sent to it yet.
struct Talking {
    s: MicScene,
    radio: SlowRadio,
    page: Arc<Mutex<Page>>,
    t: f64,
}

impl Talking {
    fn new(slow: &'static str, late: impl FnOnce(Arc<AtomicU64>) -> Late) -> Self {
        let mut s = MicScene::new();
        {
            let mut e = s.engine.lock().unwrap();
            e.set_license_class("extra");
            e.set_frequency(14.250, "20m", "USB");
        }
        let page = Arc::new(Mutex::new(Page {
            hold: s.hold.clone(),
            feed: s.feed.clone(),
            origin: s.origin,
            tick: START,
            sent: 0,
            talking: true,
        }));
        let talks = Arc::clone(&page);
        let radio = SlowRadio::new(
            "14250000\n",
            slow,
            late(Arc::clone(&s.state.tick_ms)),
            Box::new(move |ms| talks.lock().unwrap().send(ms)),
        );
        s.rig = Rig::rigctld(&radio.addr);
        let t = START;
        Self { s, radio, page, t }
    }

    /// One tick, and 20 ms to the next: when it began.
    fn tick(&mut self) -> f64 {
        let t = self.t;
        {
            let mut page = self.page.lock().unwrap();
            page.tick = t;
            page.send(0);
        }
        self.s.step(t);
        self.t += self.s.state.tick_ms.swap(0, SeqCst) as f64 + 20.0;
        t
    }
}

/// ⭐ A REMOTE OVER OUTLIVES THE CAT WORK BEFORE ITS KEY. The press lands while the radio still owes
/// the answer to the mode set of the same tick. At 310 ms late and more, that wait used up the
/// key's whole hold: the radio was unkeyed before the lead-in was over, with nothing played and no
/// word why. The key's own answer late plays too, as it did, and makes the hold no longer.
#[test]
fn a_remote_over_plays_though_the_mode_set_before_its_key_is_answered_late() {
    let mut holds = Vec::new();
    for (slow, late, before) in waits("M ") {
        let mut p = Talking::new(slow, |tick| Late::OnClock(tick, late));
        let mut keyed = None;
        while p.t < START + late as f64 + 700.0 {
            let t = p.tick();
            if p.s.state.mic_keyed && keyed.is_none() {
                keyed = Some((t, p.s.state.tx_until_ms));
            }
        }
        let (t, hold) = keyed.expect("premise: the over keyed");
        assert_eq!(
            p.radio.keys(),
            ["T 1"],
            "{slow:?} {late} ms late: the over was cut ({:?})",
            p.s.feed.status().ended
        );
        assert!(p.s.rig.keyed && p.s.state.mic_keyed, "{slow:?} {late}");
        assert!(
            p.s.backend.played.contains(&0.5),
            "{slow:?} {late} ms late: no voice was played"
        );
        holds.push((t, before, hold));
    }
    for (t, before, hold) in holds {
        assert_350_from_the_key("Remote microphone", t, before, hold);
    }
}

/// ⛔ A LONGER WAIT BEFORE THE KEY STILL ENDS THE OVER: 600 ms of the operator's audio has piled up
/// behind it, more than an over may run behind, and no limit is widened for it. The page is told
/// the radio was slow, not that the operator's audio stopped arriving, nor nothing.
#[test]
fn a_longer_wait_before_the_key_still_ends_the_over_and_says_why() {
    let mut p = Talking::new("M ", |tick| Late::Both(tick, 600));
    while p.t < START + 600.0 + 700.0 {
        p.tick();
    }
    assert_eq!(p.radio.keys().first().map(String::as_str), Some("T 1"));
    assert_eq!(p.radio.keys().last().map(String::as_str), Some("T 0"));
    assert!(!p.s.rig.keyed && p.s.state.tx_until_ms.is_none());
    assert_eq!(told(&p.s), ("RadioSlow".to_string(), "radioSlow".into()));
}

/// ⛔ WITH NO MORE AUDIO AFTER THE KEY THE RADIO IS UNKEYED WITHIN 350 MS OF IT, though the mode set
/// before the key was answered late: the hold starts at the key, and is no longer for that.
#[test]
fn with_no_audio_after_a_delayed_key_the_radio_is_unkeyed_within_the_hold() {
    let mut p = Talking::new("M ", |tick| Late::OnClock(tick, 360));
    p.tick();
    assert!(p.s.state.mic_keyed, "premise: keyed in that tick");
    p.page.lock().unwrap().talking = false;
    while p.t <= START + 360.0 + 350.0 {
        p.tick();
    }
    let keys = p.radio.keys();
    assert!(!p.s.rig.keyed, "keyed 350 ms after the key: {keys:?}");
    assert_eq!(keys.last().map(String::as_str), Some("T 0"));
    assert_eq!(p.s.state.tx_until_ms, None);
}

/// A Remote scene on the test's own clock, on a rig slow to answer `slow`, keyed or about to be.
fn on_the_tests_clock(slow: &'static str, late: Late, meanwhile: Meanwhile) -> MicScene {
    let mut s = MicScene::new();
    {
        let mut e = s.engine.lock().unwrap();
        e.set_license_class("extra");
        e.set_frequency(14.250, "20m", "USB");
    }
    let radio = SlowRadio::new("14250000\n", slow, late, meanwhile);
    s.rig = Rig::rigctld(&radio.addr);
    for k in 0..10 {
        s.step(f64::from(k) * 20.0); // the dial and the mode are set before the press
    }
    s
}

/// ⛔ EVERY STOP ENDS THE OVER ON THE NEXT TICK, ALSO WHILE A CAT ANSWER IS LATE: the stop comes
/// while the radio still owes the answer to the mode set before the key, or to the key itself. The
/// radio is left unkeyed, no voice is played and no hold stands.
#[test]
fn every_stop_during_a_late_answer_ends_the_over_on_the_next_tick() {
    use tempo_app::remote_control::{ptt_hold::PttHold, Revocation};
    type Stop = fn(&Mutex<Engine>, &PttHold, &Revocation);
    let stops: [(&str, Stop); 5] = [
        ("Stop TX and Esc", |e, _, _| e.lock().unwrap().halt_tx()),
        ("the release", |_, hold, _| hold.release(MIC_PRESS)),
        ("a lost connection", |_, _, link| link.revoke()),
        ("the watchdog", |e, _, _| {
            e.lock().unwrap().trip_tx_watchdog_for_test()
        }),
        ("TX Off", |e, _, _| e.lock().unwrap().set_tx_enabled(false)),
    ];
    for slow in ["M ", "T 1"] {
        for (name, stop) in stops {
            let mut s = MicScene::new();
            {
                let mut e = s.engine.lock().unwrap();
                e.set_license_class("extra");
                e.set_frequency(14.250, "20m", "USB");
            }
            let (engine, hold, link) = (
                Arc::clone(&s.engine),
                s.hold.clone(),
                s.presence.revocation(),
            );
            let mut once = Some(stop);
            let radio = SlowRadio::new(
                "14250000\n",
                slow,
                Late::ForReal(120),
                Box::new(move |_| {
                    if let Some(stop) = once.take() {
                        stop(&engine, &hold, &link);
                    }
                }),
            );
            s.hold.hold(MIC_PRESS, s.mono(START));
            s.step(START); // arms, on the scene's first rig (VOX)
            s.rig = Rig::rigctld(&radio.addr);
            s.state.last_mode.clear(); // the mode is due again, on the tick that keys
            s.tick(START + 20.0, true);
            s.tick(START + 40.0, true);
            assert!(
                *radio.answered.lock().unwrap(),
                "{name}, {slow:?} late: premise: the late answer was asked for"
            );
            let keys = radio.keys();
            assert!(!s.rig.keyed, "{name}, {slow:?} late: still keyed: {keys:?}");
            assert_ne!(
                keys.last().map(String::as_str),
                Some("T 1"),
                "{name}, {slow:?} late: the radio was left keyed"
            );
            assert_eq!(s.state.tx_until_ms, None, "{name}, {slow:?} late: a hold");
            assert!(
                s.backend.played.is_empty(),
                "{name}, {slow:?} late: audio went out"
            );
            s.tick(START + 60.0, true);
            assert!(!s.rig.keyed, "{name}, {slow:?} late: keyed again");
        }
    }
}

/// ⛔ A KEY THE RADIO NEVER ANSWERS LEAVES NOTHING KEYED: with the page gone quiet behind it, the
/// release goes out by the end of the hold and nothing keys again.
#[test]
fn a_key_never_answered_is_released_within_the_hold() {
    let radio = SlowRadio::new("14250000\n", "T 1", Late::Never, Box::new(|_| {}));
    let mut s = MicScene::new();
    {
        let mut e = s.engine.lock().unwrap();
        e.set_license_class("extra");
        e.set_frequency(14.250, "20m", "USB");
    }
    s.rig = Rig::rigctld(&radio.addr);
    s.hold.hold(MIC_PRESS, s.mono(START));
    s.step(START);
    s.tick(START + 20.0, true); // one frame: the key
    assert_eq!(radio.keys(), ["T 1"], "premise: the key went out");
    let mut t = START + 40.0;
    while t <= START + 20.0 + 350.0 + 20.0 {
        s.tick(t, false);
        t += 20.0;
    }
    let keys = radio.keys();
    assert_eq!(keys.first().map(String::as_str), Some("T 1"));
    assert!(
        keys.len() > 1 && keys[1..].iter().all(|k| k == "T 0"),
        "not released within the hold: {keys:?}"
    );
    assert_eq!(s.state.tx_until_ms, None);
}

/// What the page is told of the over's end, and what the driving computer's snapshot says of it.
fn told(s: &MicScene) -> (String, serde_json::Value) {
    let ended = s.feed.status().ended;
    let snap = serde_json::to_value(s.engine.lock().unwrap().snapshot()).unwrap();
    (
        ended.map_or("none".to_string(), |why| format!("{why:?}")),
        snap["radio"]["streamMicEnded"].clone(),
    )
}

/// ⭐ AN OVER A STALL ENDED SAYS WHOSE STALL IT WAS. The loop comes back 900 ms after the key: the
/// over ends, as it always did. With the radio's answer late and the page talking all along, the
/// radio was too slow; with the page talking and the radio prompt, the station fell behind; with
/// the page quiet, and only then, its audio stopped arriving. CONTROL: a Stop during the same stall
/// is a stop.
#[test]
fn an_over_ended_by_a_stall_says_whose_it_was() {
    for (what, late, talking, stop, ended, snap) in [
        ("a slow radio", 250, true, false, "RadioSlow", "radioSlow"),
        (
            "a slow station",
            0,
            true,
            false,
            "StationSlow",
            "stationSlow",
        ),
        ("no audio", 250, false, false, "AudioGap", ""),
        ("a stop", 250, true, true, "Stopped", ""),
    ] {
        let mut s = on_the_tests_clock("T 1", Late::ForReal(late), Box::new(|_| {}));
        s.hold.hold(MIC_PRESS, s.mono(START));
        s.step(START);
        s.tick(START + 20.0, true);
        assert!(s.state.mic_keyed, "{what}: premise: keyed");
        let mut t = START + 40.0;
        while t <= START + 920.0 {
            s.hold.hold(MIC_PRESS, s.mono(t));
            if talking {
                let _ = s.frame(t, 0.5);
            }
            t += 20.0;
        }
        if stop {
            s.engine.lock().unwrap().halt_tx();
        }
        s.step(START + 920.0);
        assert!(!s.rig.keyed, "{what}: the stall no longer ends the over");
        assert_eq!(s.state.tx_until_ms, None, "{what}");
        let snap = if snap.is_empty() {
            serde_json::Value::Null
        } else {
            snap.into()
        };
        assert_eq!(told(&s), (ended.to_string(), snap), "{what}");
    }
}

/// ⭐ AN OVER WHOSE HOLD RAN OUT UNDER IT IS NOT CALLED STOPPED: nobody stopped it. The page was told
/// "stopped", for which it says nothing at all.
#[test]
fn an_over_whose_hold_ran_out_is_not_called_stopped() {
    for (what, late, ended) in [
        ("a slow radio", 250, "RadioSlow"),
        ("a slow station", 0, "StationSlow"),
    ] {
        let mut s = on_the_tests_clock("T 1", Late::ForReal(late), Box::new(|_| {}));
        s.hold.hold(MIC_PRESS, s.mono(START));
        s.step(START);
        s.tick(START + 20.0, true);
        assert!(s.state.mic_keyed, "{what}: premise: keyed");
        s.state.tx_until_ms = Some(START + 30.0); // run out, inside the lead-in
        s.tick(START + 40.0, true);
        assert!(!s.rig.keyed, "{what}: premise: the deadline unkeyed");
        s.tick(START + 60.0, true);
        assert!(!s.state.mic_keyed, "{what}: the over came back");
        assert_eq!(told(&s).0, ended, "{what}");
        // The next press starts clean.
        s.hold.release(MIC_PRESS);
        s.step(START + 80.0);
        s.hold.hold(
            "20000000-0000-4000-8000-00000000000b",
            s.mono(START + 100.0),
        );
        s.step(START + 100.0);
        assert_eq!(
            told(&s),
            ("none".to_string(), serde_json::Value::Null),
            "{what}: the last over's reason outlived the next press"
        );
    }
}

/// ⛔ AUDIO THAT COMES TOO LATE OR OUT OF PLACE IS NOT THE STATION'S STALL. The loop ticks every 20 ms
/// and the radio is prompt; what changes is what arrives: the network 150 ms slower from the middle
/// of the over on, the page's audio clock jumping, or a second of voice coming in one lump behind
/// the press. Frames go on arriving, none can be played, and the over ends as it always did. The
/// page is told its audio stopped arriving, never that the station did not keep up. CONTROL: the
/// same page with the loop away for 900 ms is told the station did not.
#[test]
fn audio_that_comes_late_is_not_called_a_slow_station() {
    for (what, ended) in [
        ("a slower network", "AudioGap"),
        ("the page's clock jumps", "AudioGap"),
        ("one lump", "AudioGap"),
        ("the loop late, a slower network a second later", "AudioGap"),
        ("the loop away", "StationSlow"),
    ] {
        let mut s = MicScene::new();
        s.hold.hold(MIC_PRESS, s.mono(START));
        s.step(START);
        let mut waiting = std::collections::VecDeque::new();
        let mut keyed = false;
        for k in 1..100_u64 {
            let t = START + (20 * k) as f64;
            let late = match what {
                "a slower network" if k >= 30 => 150.0,
                "the loop late, a slower network a second later" if k >= 70 => 150.0,
                "one lump" if k < 50 => 1_000.0 - (20 * k) as f64,
                _ => 0.0,
            };
            let jump = if what == "the page's clock jumps" && k >= 30 {
                35
            } else {
                0
            };
            waiting.push_back((t + late, k, k + jump));
            s.hold.hold(MIC_PRESS, s.mono(t));
            while let Some((at, seq, place)) = waiting.front().copied().filter(|w| w.0 <= t) {
                waiting.pop_front();
                let _ = s.feed.push(tempo_app::mic::MicFrame {
                    seq,
                    media: MIC.samples(20) * place,
                    arrived: s.mono(at),
                    samples: vec![0.5; MIC.samples(20) as usize],
                });
            }
            if what == "the loop away" && (30..75).contains(&k) {
                continue;
            }
            s.step(t);
            if k == 20 && what.starts_with("the loop late") {
                let mut e = s.engine.lock().unwrap();
                e.observe_radio_wait(Duration::from_millis(250), s.mono(t));
            }
            keyed |= s.rig.keyed;
            if keyed && !s.state.mic_keyed {
                break;
            }
        }
        assert!(keyed, "{what}: premise: the over keyed");
        assert!(!s.rig.keyed, "{what}: the over no longer ends");
        assert_eq!(told(&s).0, ended, "{what}");
    }
}

/// ⛔ A CHANGED PC CLOCK IS NOT A SLOW STATION. The clock steps back 10 s under the over; the hold is
/// on the old time, so it is ended at once (the interlock), and the page is told what it was told
/// before the station had a word for its own stall.
#[test]
fn an_over_a_changed_clock_ended_is_not_called_a_slow_station() {
    const BACK: f64 = 10_000.0;
    let mut s = MicScene::new();
    s.hold.hold(MIC_PRESS, s.mono(START));
    s.step(START);
    for k in 1..=20 {
        s.tick(START + 20.0 * f64::from(k), true);
    }
    assert!(s.state.mic_keyed && s.rig.keyed, "premise: keyed");
    // The steady clock runs on; only the clock on the wall goes back.
    stage_clock_step(&mut s.state, -BACK);
    s.origin += Duration::from_millis(BACK as u64);
    s.state.mono_origin = Some(s.origin);
    let t = START + 420.0 - BACK;
    s.hold.hold(MIC_PRESS, s.mono(t));
    s.step(t);
    assert!(!s.rig.keyed, "the over outlived its clock");
    s.step(t + 20.0);
    assert!(!s.state.mic_keyed, "the over came back");
    assert_eq!(told(&s), ("Stopped".into(), serde_json::Value::Null));
}

/// ⛔ AN OVER SOMETHING ELSE UNKEYED IS NOT THE STATION'S STALL, though the over before it was: a hard
/// stop or a rebuild clears the hold under it, and the hold it took had not run out.
#[test]
fn an_over_unkeyed_under_it_is_no_stall_though_the_last_one_was() {
    let mut s = MicScene::new();
    let mut t = START;
    for (press, runs_out, ended) in [
        (MIC_PRESS, true, "StationSlow"),
        (
            "20000000-0000-4000-8000-00000000000b",
            false,
            "Stopped", // what a hard stop is
        ),
    ] {
        s.hold.hold(press, s.mono(t));
        s.step(t);
        // Inside the lead-in: no audio has extended the hold.
        for _ in 0..2 {
            t += 20.0;
            s.hold.hold(press, s.mono(t));
            let _ = s.frame(t, 0.5);
            s.step(t);
        }
        assert!(s.state.mic_keyed, "{ended}: premise: keyed");
        s.state.tx_until_ms = runs_out.then_some(t);
        for _ in 0..2 {
            t += 20.0;
            s.hold.hold(press, s.mono(t));
            s.step(t);
        }
        assert!(!s.state.mic_keyed && !s.rig.keyed, "{ended}: still keyed");
        assert_eq!(told(&s).0, ended);
        s.hold.release(press);
        t += 20.0;
        s.step(t);
        t += 20.0;
    }
}

/// ⛔ AN OLD WAIT ON THE RADIO IS NOT BLAMED FOR A LATER STALL: the radio was slow at the start of the
/// over and prompt since; a second later the loop itself is away for 900 ms. CONTROL: with the
/// wait 100 ms before the end, it was the radio.
#[test]
fn a_radio_slow_a_second_ago_is_not_blamed_for_a_later_stall() {
    for (ago, ended) in [(1_900, "StationSlow"), (100, "RadioSlow")] {
        let mut s = MicScene::new();
        s.hold.hold(MIC_PRESS, s.mono(START));
        s.step(START);
        let (away, back) = (START + 1_000.0, START + 1_900.0);
        let slow = s.mono(back - f64::from(ago));
        let mut t = START + 20.0;
        while t < back {
            s.hold.hold(MIC_PRESS, s.mono(t));
            let _ = s.frame(t, 0.5);
            if t < away {
                s.step(t);
            }
            t += 20.0;
        }
        assert!(s.state.mic_keyed, "{ago} ms: premise: keyed");
        let mut e = s.engine.lock().unwrap();
        e.observe_radio_wait(Duration::from_millis(250), slow);
        drop(e);
        s.step(back);
        assert!(!s.rig.keyed, "{ago} ms: the stall no longer ends the over");
        assert_eq!(told(&s).0, ended, "{ago} ms");
    }
}

/// ⛔ NO KEY WHILE THE RADIO OWES THE SPLIT RELEASE: it may still transmit on the last over's VFO B.
/// The Remote microphone's press then keys nothing and plays nothing. CONTROL: the same press with
/// nothing owed keys.
#[test]
fn a_remote_over_does_not_key_while_a_split_release_is_owed() {
    for owed in [true, false] {
        let mut s = MicScene::new();
        s.rig.split_release_pending = owed;
        s.hold.hold(MIC_PRESS, s.mono(START));
        s.step(START);
        let mut keyed = false;
        for k in 1..=15 {
            s.tick(START + 20.0 * f64::from(k), true);
            keyed |= s.rig.keyed || s.state.mic_keyed;
        }
        assert_eq!(s.rig.split_release_pending, owed, "premise: still owed");
        assert_eq!(keyed, !owed, "owed: {owed}");
        assert_eq!(s.backend.played.contains(&0.5), !owed, "owed: {owed}");
    }
}
