//! ⛔ THE TEN SECONDS OF A HELD KEY RUN FROM THE PRESS, AS THE HAND MAKES IT, through every lock that shuts
//! and opens over it; and a press that waited while a bird's tone failed never goes out with the last
//! bird's. Every stopwatch here starts at the one press that was taken and never looks at the engine
//! again, which says "not held" under a lock.

use super::*;

const LATEST: Duration = Duration::from_millis(10_300);

fn press(s: &Pass, tune: bool, on: bool) {
    let mut e = s.engine.lock().unwrap();
    if tune {
        e.set_tune(on);
    } else {
        e.set_ptt(on);
    }
}

fn taken(s: &Pass, tune: bool) -> bool {
    let e = s.engine.lock().unwrap();
    if tune {
        e.tuning()
    } else {
        e.manual_ptt()
    }
}

/// What came of one press, made once and held to the end.
#[derive(Debug)]
struct Came {
    key: Option<(u64, u32)>,
    after: Duration,
    tx_on: bool,
    said: String,
}

/// SO-50 worked, a voice memory playing for `plays` ms more, every line that starts with `line` failing
/// as `fault` for `until` ms, and PO-101 picked. The press is made as soon as one is taken, and held.
/// `split`: SPLIT off and on again, so long after the press.
struct Behind {
    tune: bool,
    line: &'static str,
    fault: Fault,
    until: u64,
    plays: u64,
    split: Option<(u64, u64)>,
}

impl Behind {
    fn runs(&self) -> (Pass, Came) {
        let mut s = Pass::new(FT991);
        s.pick(SO50_FM, FM);
        s.go(12);
        s.engine.lock().unwrap().set_tx_enabled(true);
        assert!(s.engine.lock().unwrap().request_voice_mem(1), "scene");
        s.live_for(Duration::from_millis(200));
        s.radio.lock().unwrap().fault = Some((self.line, self.fault, usize::MAX));
        s.pick_as_the_command(PO101, FM);
        let before = s.radio.lock().unwrap().keys.len();
        let (began, mut at) = (Instant::now(), None::<Instant>);
        let (mut off, mut on) = (false, false);
        while at.map_or(began, |at| at).elapsed() < Duration::from_secs(20) {
            let since = |ms: u64| began.elapsed() >= Duration::from_millis(ms);
            {
                let mut r = s.radio.lock().unwrap();
                if since(self.plays) {
                    r.sends_until = None;
                }
                if since(self.until) {
                    r.fault = None;
                }
            }
            if at.is_none() {
                press(&s, self.tune, true);
                at = taken(&s, self.tune).then(Instant::now);
            }
            if let (Some((shut, open)), Some(at)) = (self.split, at) {
                let held = |ms| at.elapsed() >= Duration::from_millis(ms);
                if held(shut) && !std::mem::replace(&mut off, true) {
                    let mut e = s.engine.lock().unwrap();
                    e.request_operator_split(None).unwrap();
                }
                if held(open) && !std::mem::replace(&mut on, true) {
                    s.radio.lock().unwrap().fault = None;
                    let mut e = s.engine.lock().unwrap();
                    let _ = e.request_operator_split(Some(145.9));
                }
            }
            s.live_for(Duration::from_millis(20));
            if s.radio.lock().unwrap().keys.len() > before {
                break;
            }
        }
        let after = at.expect("scene: the press is taken").elapsed();
        let key = s.radio.lock().unwrap().keys.get(before).copied();
        let (tx_on, said) = {
            let e = s.engine.lock().unwrap();
            let said = e.snapshot().radio.audio_error.unwrap_or_default();
            (e.tx_enabled(), said)
        };
        let came = Came {
            key,
            after,
            tx_on,
            said,
        };
        (s, came)
    }
}

/// Every one of `scenes` side by side: on the uplink with its tone within ten seconds, or dropped and
/// said. How many keyed.
fn in_time_with_the_tone_or_never(scenes: Vec<(String, Behind)>) -> usize {
    let bad = Mutex::new(Vec::new());
    let keyed = Mutex::new(0);
    std::thread::scope(|t| {
        for (what, scene) in &scenes {
            let (bad, keyed) = (&bad, &keyed);
            t.spawn(move || {
                let (_, c) = scene.runs();
                println!("{what}: {c:?}");
                let good = match c.key {
                    Some(on) => {
                        *keyed.lock().unwrap() += 1;
                        on == (PO101.1, 1413) && c.after < LATEST
                    }
                    None => !c.tx_on && !c.said.is_empty(),
                };
                if !good {
                    bad.lock().unwrap().push(format!("{what}: {c:?}"));
                }
            });
        }
    });
    let bad = bad.into_inner().unwrap();
    assert!(
        bad.is_empty(),
        "{} of {}: {bad:#?}",
        bad.len(),
        scenes.len()
    );
    keyed.into_inner().unwrap()
}

/// ⛔ Nexus's own copy to VFO B locks transmit for a moment, and opens it again: the press held through it
/// went out up to 14 seconds after it was made, with the last bird's tone.
#[test]
fn a_lock_of_nexus_s_own_does_not_start_the_ten_seconds_again() {
    let mut scenes = Vec::new();
    for tune in [false, true] {
        for (line, until) in [
            ("W ", 13_000),
            ("W ", 18_000),
            ("w OI", 10_000),
            ("w OI", 13_000),
            ("w OI", 18_000),
        ] {
            let scene = Behind {
                tune,
                line,
                fault: Fault::Held,
                until,
                plays: 4_500,
                split: None,
            };
            scenes.push((format!("tune {tune}, {line:?} until {until}"), scene));
        }
    }
    in_time_with_the_tone_or_never(scenes);
}

/// ⛔ Nor does SPLIT off and on again, 12 to 16 seconds after the press.
#[test]
fn split_off_and_on_does_not_start_the_ten_seconds_again() {
    let mut scenes = Vec::new();
    for tune in [false, true] {
        for (shut, open) in [(1_500, 3_000), (1_500, 12_000), (4_000, 16_000)] {
            let scene = Behind {
                tune,
                line: "w TX",
                fault: Fault::Held,
                until: u64::MAX,
                plays: 6_000,
                split: Some((shut, open)),
            };
            scenes.push((format!("tune {tune}, SPLIT off {shut}, on {open}"), scene));
        }
    }
    in_time_with_the_tone_or_never(scenes);
}

/// ⛔ ON TIME, BUT WITH THE LAST BIRD'S TONE: once Nexus leaves the tone to the operator, a press that waited
/// for it does not go out, it is dropped and says why. The next one goes out: by then the CAT line has
/// said that the tone is to be set by hand.
#[test]
fn a_press_that_waited_for_a_tone_that_failed_does_not_go_out() {
    let mut scenes = Vec::new();
    for tune in [false, true] {
        for (line, fault) in [
            ("W ", Fault::Refused),
            ("w OI", Fault::Refused),
            ("w ", Fault::LostNotTaken),
            ("w OI", Fault::Held),
            ("C ", Fault::Refused),
        ] {
            let plays = if line == "w OI" { 0 } else { 4_500 };
            let scene = Behind {
                tune,
                line,
                fault,
                until: u64::MAX,
                plays,
                split: None,
            };
            scenes.push((format!("tune {tune}, {line:?} {fault:?}"), scene));
        }
    }
    in_time_with_the_tone_or_never(scenes);
}

#[test]
fn the_press_after_a_tone_that_failed_goes_out() {
    let scene = Behind {
        tune: false,
        line: "w OI",
        fault: Fault::Refused,
        until: u64::MAX,
        plays: 0,
        split: None,
    };
    let (mut s, came) = scene.runs();
    assert_eq!(came.key, None);
    assert!(
        came.said
            .starts_with("Not sent: Nexus could not set the tone"),
        "{}",
        came.said
    );
    assert!(s.says().starts_with(&by_hand("141.3")), "{}", s.says());
    press(&s, false, false);
    s.live_for(Duration::from_millis(200));
    s.engine.lock().unwrap().set_tx_enabled(true);
    let before = s.radio.lock().unwrap().keys.len();
    press(&s, false, true);
    s.live_for(Duration::from_millis(500));
    let keys = s.radio.lock().unwrap().keys[before..].to_vec();
    assert_eq!(keys.first().map(|k| k.0), Some(PO101.1));
}

/// ⛔ AN OVER THAT A LOCK CUTS IS OVER. The PTT or Tune still held does not key again by itself when the
/// lock opens, however soon; a new press does.
#[test]
fn an_over_cut_by_a_lock_does_not_come_back_by_itself() {
    let run = |tune: bool, shut_for: u64, twice: bool| {
        let what = format!("tune {tune}, shut for {shut_for}, pressed twice {twice}");
        let mut s = Pass::new(FT991);
        s.pick(SO50_FM, FM);
        s.go(12);
        s.engine.lock().unwrap().set_tx_enabled(true);
        press(&s, tune, true);
        s.live_for(Duration::from_millis(600));
        if twice {
            // So fast that the loop never sees it let go of.
            press(&s, tune, false);
            press(&s, tune, true);
            s.live_for(Duration::from_millis(600));
        }
        assert!(s.radio.lock().unwrap().keyed, "scene: on the air, {what}");
        s.engine.lock().unwrap().set_license_class("novice");
        s.live_for(Duration::from_millis(shut_for));
        assert!(!s.radio.lock().unwrap().keyed, "scene: cut, {what}");
        let keys = s.radio.lock().unwrap().keys.len();
        s.engine.lock().unwrap().set_license_class("extra");
        s.live_for(Duration::from_millis(1_500));
        let now = s.radio.lock().unwrap().keys.len();
        println!("{what}: {} more keys", now - keys);
        let more = now - keys;
        if !tune {
            let said = s.engine.lock().unwrap().snapshot().radio.audio_error;
            let said = said.unwrap_or_default();
            assert!(said.contains("press it again"), "{what}: {said:?}");
        }
        press(&s, tune, false);
        s.live_for(Duration::from_millis(300));
        let keys = s.radio.lock().unwrap().keys.len();
        s.engine.lock().unwrap().set_tx_enabled(true);
        press(&s, tune, true);
        s.live_for(Duration::from_millis(600));
        let again = s.radio.lock().unwrap().keys.len() - keys;
        (what, more, again)
    };
    std::thread::scope(|t| {
        let shut = [300, 2_000];
        let runs: Vec<_> = shut
            .into_iter()
            .flat_map(|ms| [false, true].map(|tune| (tune, ms)))
            .flat_map(|(tune, ms)| [false, true].map(|twice| (tune, ms, twice)))
            .map(|(tune, ms, twice)| t.spawn(move || run(tune, ms, twice)))
            .collect::<Vec<_>>()
            .into_iter()
            .map(|r| r.join().unwrap())
            .collect();
        let back: Vec<_> = runs.iter().filter(|r| r.1 != 0).collect();
        assert!(back.is_empty(), "keyed again: {back:?}");
        assert!(runs.iter().all(|r| r.2 == 1), "a new press: {runs:?}");
    });
}

/// ⛔ A message queued is no younger than a press: one of the voice keyer's goes out within ten seconds of
/// being sent, with the tone, or it is dropped and said, whichever question the radio leaves
/// unanswered, and with SPLIT switched off and on again under it. The reason for each wait changes on
/// the way, and some have no limit of their own.
#[test]
fn a_message_goes_out_in_ten_seconds_or_never() {
    let run = |mute: &'static str, plays: u64, split: bool| {
        let mut s = Pass::new(FT991);
        s.pick(SO50_FM, FM);
        s.go(12);
        s.engine.lock().unwrap().set_tx_enabled(true);
        assert!(s.engine.lock().unwrap().request_voice_mem(1), "scene");
        s.live_for(Duration::from_millis(200));
        s.radio.lock().unwrap().fault = Some((mute, Fault::Held, usize::MAX));
        s.pick_as_the_command(PO101, FM);
        let before = s.radio.lock().unwrap().keys.len();
        let (began, mut sent) = (Instant::now(), None::<Instant>);
        let (mut off, mut on) = (false, false);
        while sent.unwrap_or(began).elapsed() < Duration::from_secs(16) {
            if began.elapsed() >= Duration::from_millis(plays) {
                s.radio.lock().unwrap().sends_until = None;
            }
            if sent.is_none() {
                let message = vec![0.1; 12_000];
                let taken = s.engine.lock().unwrap().send_voice(message).is_ok();
                sent = taken.then(Instant::now);
            }
            let since = |ms| sent.is_some_and(|at| at.elapsed() > Duration::from_millis(ms));
            for (due, ms, tx) in [(&mut off, 1_100, None), (&mut on, 7_800, Some(145.9))] {
                if split && since(ms) && !std::mem::replace(due, true) {
                    let mut e = s.engine.lock().unwrap();
                    let _ = e.request_operator_split(tx);
                }
            }
            s.live_for(Duration::from_millis(20));
            if s.radio.lock().unwrap().keys.len() > before {
                break;
            }
        }
        let after = sent.expect("scene: it is taken").elapsed();
        let key = s.radio.lock().unwrap().keys.get(before).copied();
        let e = s.engine.lock().unwrap();
        let said = e.snapshot().radio.audio_error;
        println!("{mute:?}, plays {plays}, split {split}: {key:?} after {after:?}, {said:?}");
        match key {
            Some(on) => on == (PO101.1, 1413) && after < LATEST,
            // SPLIT off locks transmit, and the engine drops a message under a lock.
            None if e.tx_enabled() => split && e.tx_owner().is_none(),
            None => said.is_some(),
        }
    };
    std::thread::scope(|t| {
        let runs: Vec<_> = ["t", "f", "w TX", "w OI", "nothing"]
            .into_iter()
            .flat_map(|mute| [(mute, 0, false), (mute, 4_500, false), (mute, 4_500, true)])
            .map(|(mute, plays, split)| {
                let run = t.spawn(move || run(mute, plays, split));
                (mute, (plays, split), run)
            })
            .collect();
        let good = runs.into_iter().map(|(m, p, r)| (m, p, r.join().unwrap()));
        let bad: Vec<_> = good.filter(|r| !r.2).collect();
        assert!(bad.is_empty(), "late, wrong or not said: {bad:?}");
    });
}
