//! With the real program and the real thread, at the speed of a radio: what a station sends comes out
//! of the speaker, and nothing of it stays when FreeDV is left.
//!
//! Other tests of this process run a receive thread too, and only this one's count. A busy computer
//! may stand still for a second: what a station has to say is waited for, never a moment for it set.

use super::*;
use crate::freedv_proc::{protocol::SPEECH_SAMPLES, tests::unanswered};
use crate::rxdsp::RxDsp;
use std::path::PathBuf;
use std::sync::OnceLock;
use tempo_app::engine::{Engine, MeterFeed, SpectrumFeed};

mod off_frequency;

const PATIENCE: Duration = Duration::from_secs(60);

/// The program is another crate's, and a copy of Opus comes with each: cargo is asked to build it, as
/// in `tests/freedv_helper.rs`.
fn program() -> PathBuf {
    let out = tempo_core::process::command(env!("CARGO"))
        .args(["build", "--offline", "-p", "freedv-helper"])
        .args(["--message-format", "json-render-diagnostics"])
        .current_dir(env!("CARGO_MANIFEST_DIR"))
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let said = String::from_utf8(out.stdout).unwrap();
    let messages = said
        .lines()
        .filter_map(|l| serde_json::from_str::<serde_json::Value>(l).ok());
    let mut programs = messages.filter_map(|m| m["executable"].as_str().map(PathBuf::from));
    programs.next().expect("cargo named no program")
}

static PROGRAM: OnceLock<PathBuf> = OnceLock::new();

/// The tests here count and stop the programs of this process.
static ALONE: Mutex<()> = Mutex::new(());

/// The threads that asked for a program here.
static MINE: Mutex<Vec<std::ffi::OsString>> = Mutex::new(Vec::new());

fn start() -> FreedvProc {
    // Linux names the thread that reads this: "<process>/task/<thread>".
    let me = std::fs::read_link("/proc/thread-self").unwrap();
    let me = me.file_name().unwrap().to_owned();
    MINE.lock().unwrap().push(me);
    FreedvProc::start_program(PROGRAM.get().unwrap().clone(), true)
}

/// The programs of this name that this process has started and that still run.
fn programs() -> usize {
    let mine = std::process::id().to_string();
    let stats = std::fs::read_dir("/proc")
        .unwrap()
        .flatten()
        .filter_map(|d| {
            let stat = std::fs::read_to_string(d.path().join("stat")).ok()?;
            let mut fields = stat.split_once(" (nexus-radev2) ")?.1.split(' ');
            (fields.next() != Some("Z") && fields.next() == Some(mine.as_str())).then_some(())
        });
    stats.count()
}

/// The receive threads of this test that still run.
fn threads() -> usize {
    let mine = MINE.lock().unwrap();
    let name = |t: &std::ffi::OsString| {
        let at = std::path::Path::new("/proc/self/task").join(t);
        std::fs::read_to_string(at.join("comm")).ok()
    };
    let names = mine.iter().filter_map(name);
    names.filter(|n| n.trim() == "freedv-rx").count()
}

/// The program and the thread go in their own time.
fn all_gone() {
    let start = Instant::now();
    while (programs(), threads()) != (0, 0) {
        assert!(start.elapsed() < PATIENCE, "left behind");
        std::thread::sleep(Duration::from_millis(5));
    }
}

/// Speech at 16 kHz: a recording (16-bit mono, no header), or voiced "syllables", a 120 Hz pulse train
/// through two resonances.
fn speech(seconds: usize) -> Vec<i16> {
    if let Some(file) = std::env::var_os("NEXUS_FREEDV_SPEECH") {
        return crate::freedv_proc::protocol::to_samples(&std::fs::read(file).unwrap());
    }
    let mut state = [[0f32; 2]; 2];
    let mut one = |n: usize| {
        let mut x = f32::from(u8::from(n % 8_000 < 4_800 && n.is_multiple_of(133)));
        for (s, (freq, r)) in state.iter_mut().zip([(500.0f32, 0.97f32), (1_500.0, 0.95)]) {
            let w = std::f32::consts::TAU * freq / 16_000.0;
            let y = x + 2.0 * r * w.cos() * s[0] - r * r * s[1];
            *s = [y, s[0]];
            x = y;
        }
        (x * 1_500.0) as i16
    };
    (0..seconds * 16_000).map(&mut one).collect()
}

/// What a radio gives of a station that says this: 48 kHz audio. The program makes that as well.
fn station(call: &str, speech: &[i16]) -> Vec<f32> {
    let p = start();
    let wait = |what: &str, done: &mut dyn FnMut() -> bool| {
        let start = Instant::now();
        while !done() {
            assert!(start.elapsed() < PATIENCE, "{what}: {:?}", p.report());
            std::thread::sleep(Duration::from_millis(1));
        }
    };
    wait("ready", &mut || p.report().helper == Helper::Ready);
    let mut air: Vec<i16> = Vec::new();
    p.tx_begin(call).unwrap();
    for some in speech.chunks_exact(SPEECH_SAMPLES) {
        let before = air.len();
        p.tx_speech(some.try_into().unwrap()).unwrap();
        wait("audio", &mut || {
            air.extend(p.take_to_send().into_iter().flat_map(|a| a.audio));
            air.len() > before
        });
    }
    let before = air.len();
    p.tx_end().unwrap();
    wait("the end", &mut || {
        air.extend(p.take_to_send().into_iter().flat_map(|a| a.audio));
        air.len() > before
    });
    let air: Vec<f32> = air.iter().map(|s| f32::from(*s) / 65_536.0).collect();
    CaptureResampler::new(RADIO_RATE, CARD_RATE).process(&air)
}

/// A computer with a radio on a sound card. Its loop turns every 20 ms.
struct Shack {
    engine: Engine,
    tap: RxTap,
    card: Arc<SpscRing>,
    dsp: RxDsp,
    spectrum: SpectrumFeed,
    meters: MeterFeed,
    speaker: Speaker,
    rx: FreedvRx,
    due: Instant,
    /// The longest that the radio loop's part took.
    slowest: Duration,
}

impl Shack {
    fn new() -> Self {
        let engine = engine();
        let link = engine.freedv_link();
        let tap = RxTap::new();
        let card = Arc::new(SpscRing::new(8_192));
        tap.publish_card(card.clone(), CARD_RATE);
        let rx = FreedvRx::with(link, tap.freedv_audio(), start);
        Self {
            engine,
            tap,
            card,
            dsp: RxDsp::new(),
            spectrum: SpectrumFeed::default(),
            meters: MeterFeed::default(),
            speaker: Speaker::new(),
            rx,
            due: Instant::now(),
            slowest: Duration::ZERO,
        }
    }

    /// The radio hears this. What the operator hears.
    fn hear(&mut self, radio: &[f32]) -> Vec<f32> {
        let mut out = Vec::new();
        for some in radio.chunks(CARD_TICK) {
            self.card.push_slice(some);
            self.dsp.tick(&self.tap, &self.spectrum, &self.meters);
            let start = Instant::now();
            self.engine.freedv_tick();
            self.rx.tick(Some(self.speaker.feed.clone()), true);
            self.slowest = self.slowest.max(start.elapsed());
            out.extend(self.speaker.heard());
            self.due = (self.due + TICK).max(Instant::now());
            std::thread::sleep(self.due.saturating_duration_since(Instant::now()));
        }
        out
    }

    fn quiet(&mut self, ms: usize) -> Vec<f32> {
        self.hear(&vec![0.0; CARD_TICK * ms / 20])
    }

    fn shown(&self) -> FreedvNativeDto {
        self.engine.snapshot().freedv_native.unwrap()
    }

    /// A station calls until this is so, for one over at most. What is left of the over.
    fn station<'a>(
        &mut self,
        what: &str,
        over: &'a [f32],
        done: impl Fn(&FreedvNativeDto) -> bool,
    ) -> &'a [f32] {
        for (i, some) in over.chunks(CARD_TICK * 10).enumerate() {
            self.hear(some);
            if done(&self.shown()) {
                return &over[(i * CARD_TICK * 10 + some.len())..];
            }
        }
        panic!("{what}: {:?}", self.shown());
    }

    fn until(&mut self, what: &str, done: impl Fn(&Self) -> bool) {
        let start = Instant::now();
        while !done(self) {
            assert!(start.elapsed() < PATIENCE, "{what}: {:?}", self.shown());
            self.quiet(20);
        }
    }
}

type Change = fn(&mut Shack);

/// To the program.
fn signal(which: &str) {
    let mine = std::process::id().to_string();
    let sent = tempo_core::process::command("pkill")
        .args([which, "-P", &mine, "nexus-radev2"])
        .status();
    assert!(sent.unwrap().success(), "{which}");
}

/// How much of it is loud enough to be speech, and not the band.
fn voice(sound: &[f32]) -> f32 {
    let parts = sound.chunks(CARD_TICK * 25);
    let loud = |p: &&[f32]| {
        let rms = (p.iter().map(|s| s * s).sum::<f32>() / p.len() as f32).sqrt();
        rms > 0.003 && !p.contains(&BAND)
    };
    parts.clone().filter(loud).count() as f32 / parts.count() as f32
}

#[test]
fn a_station_comes_out_of_the_speaker_and_nothing_stays_behind() {
    let _alone = ALONE.lock().unwrap_or_else(|e| e.into_inner());
    PROGRAM.get_or_init(program);
    // Elsewhere the FreeDV library may be left out, and the program with it.
    if !cfg!(all(target_arch = "x86_64", target_env = "gnu")) {
        return;
    }
    // Long enough for the call to be heard twice again after a stall.
    let over = station("W1AW", &speech(20));
    all_gone();

    let mut s = Shack::new();
    // Not picked: the radio's own sound, no thread, no program, and no copy of the audio is made.
    let heard = s.hear(&over[..CARD_RATE as usize]);
    assert!(is_band(&heard));
    assert_eq!((programs(), threads()), (0, 0));
    let free = s.tap.freedv_audio();
    assert!(free.subscribe(free.source().unwrap()).is_ok(), "in use");
    assert_eq!(s.shown().helper, FreedvHelper::Off);

    s.engine.select_freedv(true);
    s.until("ready", |s| s.shown().helper == FreedvHelper::Ready);
    assert_eq!((programs(), threads()), (1, 1));
    s.quiet(200);
    // Nobody there: silence, not the band.
    assert!(is_silent(&s.quiet(1_000)));
    let shown = s.shown();
    assert!(shown.selected && !shown.in_sync && shown.heard.is_empty());

    // Somebody there. A stall near the end of the over costs the call: then the station calls again.
    let before_the_end = over.len() - CARD_RATE as usize / 2;
    let mut overs = 0;
    let (heard, shown, after) = loop {
        let heard = s.hear(&over[..before_the_end]);
        let shown = s.shown();
        s.hear(&over[before_the_end..]);
        s.quiet(1_500);
        let after = s.shown();
        overs += 1;
        let all = shown.live_call_sure && after.over_ended_call.is_some();
        if (all && voice(&heard) > 0.85) || overs == 3 {
            break (heard, shown, after);
        }
        eprintln!("the station calls again: {shown:?}, then {after:?}");
    };
    assert!(voice(&heard) > 0.85, "{} of it", voice(&heard));
    assert!(shown.in_sync && shown.squelch_open && shown.live_call_sure);
    assert_eq!(shown.live_call.as_deref(), Some("W1AW"));
    assert!(shown.snr_db.unwrap() > 10.0 && shown.offset_hz.unwrap().abs() < 5.0);
    let row = &shown.heard[0];
    assert_eq!((row.call.as_str(), row.uncertain), ("W1AW", false));
    assert!(row.times >= 2);
    assert_eq!(row.frequency_hz, Some(14_236_000));

    assert!(!after.in_sync && after.live_call.is_none());
    assert!(after.over_ended_unix.is_some());
    assert_eq!(after.over_ended_call.as_deref(), Some("W1AW"));
    assert!(is_silent(&s.quiet(500)));

    // The band as it is, while the station is followed all the same, and back.
    let two = CARD_RATE as usize * 2;
    let rest = s.station("a station", &over, |s| s.in_sync);
    s.engine.set_freedv_hear_band(true);
    s.hear(&rest[..CARD_TICK * 5]);
    let rest = &rest[CARD_TICK * 5..];
    assert!(is_band(&s.hear(&rest[..two])));
    let rest = s.station("it is still followed", &rest[two..], |s| s.in_sync);
    s.engine.set_freedv_hear_band(false);
    let mut half_seconds = rest.chunks(CARD_TICK * 25);
    assert!(
        half_seconds.any(|some| voice(&s.hear(some)) == 1.0),
        "the voice did not come back"
    );

    // Another frequency: the station and its call are gone at once, and what follows is a new one.
    // The same for another radio's sound card, and for a transmission of our own.
    let gone: [(&str, Change); 3] = [
        ("tuned", |s| s.engine.set_frequency(14.25, "20m", "USB")),
        ("another sound card", |s| {
            s.card = Arc::new(SpscRing::new(8_192));
            s.tap.publish_card(s.card.clone(), CARD_RATE);
        }),
        ("on the air", |s| s.engine.set_aprs_on_air(true)),
    ];
    for (what, change) in gone {
        s.quiet(2_500);
        let _ = s.station(what, &over, |s| s.in_sync && s.live_call.is_some());
        change(&mut s);
        s.quiet(200);
        let shown = s.shown();
        assert!(
            !shown.in_sync && shown.live_call.is_none(),
            "{what}: {shown:?}"
        );
        s.until(what, |s| s.shown().helper == FreedvHelper::Ready);
        let after = s.hear(&over[..CARD_RATE as usize]);
        if what == "on the air" {
            assert!(is_silent(&after) && !s.shown().in_sync, "{what}");
            s.engine.set_aprs_on_air(false);
        } else {
            let _ = s.station(what, &over[CARD_RATE as usize..], |s| s.in_sync);
        }
    }

    // CW: the radio's own sound, and the program waits. Back in Phone it is the same one.
    s.engine.set_operating_mode("cw", false);
    s.hear(&over[..CARD_TICK * 10]);
    assert!(is_band(&s.hear(&over[..CARD_RATE as usize])));
    assert!(!s.shown().in_sync);
    assert_eq!((programs(), threads()), (1, 1));
    s.engine.set_operating_mode("phone", false);
    s.engine.set_frequency(14.236, "20m", "USB");
    s.quiet(300);
    let _ = s.station("back in Phone", &over, |s| s.in_sync);

    // None of these changes counts as a computer that does not keep up. A busy one may have one gap.
    assert!(s.shown().gaps_last_minute < 2, "{:?}", s.shown());

    // It hangs in the middle of a station: said within a second or so, silence, and the radio loop
    // turns as before. Then it goes on.
    s.slowest = Duration::ZERO;
    signal("-STOP");
    s.hear(&over[two..two + CARD_RATE as usize * 3 / 2]);
    let shown = s.shown();
    assert_eq!(shown.helper, FreedvHelper::NotAnswering);
    assert!(!shown.in_sync && shown.live_call.is_none());
    assert!(is_silent(&s.hear(&over[..CARD_TICK * 10])));
    eprintln!("the radio loop's part at worst: {:?}", s.slowest);
    assert!(s.slowest < Duration::from_millis(500), "{:?}", s.slowest);
    signal("-CONT");
    s.until("an answer", |s| s.shown().helper == FreedvHelper::Ready);

    // It dies: said at once, silence, and it comes back.
    signal("-9");
    s.until("its end", |s| s.shown().helper != FreedvHelper::Ready);
    let shown = s.shown();
    assert_eq!(shown.helper, FreedvHelper::Restarting);
    // The first try, or the second when a stall came on top of the hang.
    assert!(!shown.in_sync && shown.attempt.is_some(), "{shown:?}");
    s.quiet(300);
    assert!(is_silent(&s.hear(&over[..CARD_TICK * 10])));
    s.until("its return", |s| s.shown().helper == FreedvHelper::Ready);
    let _ = s.station("after its return", &over, |s| s.in_sync);

    // Another mode: all of it goes, and the calls heard stay for the next time.
    s.engine.request_sideband_override(Some("USB"));
    s.hear(&over[..CARD_TICK * 5]);
    assert!(is_band(&s.hear(&over[..CARD_RATE as usize / 2])));
    s.until("the end of it all", |_| (programs(), threads()) == (0, 0));
    assert!(free.subscribe(free.source().unwrap()).is_ok(), "in use");
    let shown = s.shown();
    assert_eq!((shown.selected, shown.helper), (false, FreedvHelper::Off));
    assert!(!shown.in_sync && shown.live_call.is_none());
    assert_eq!(shown.heard.len(), 1);

    // And Nexus quits in the middle of it.
    s.engine.select_freedv(true);
    s.until("ready", |s| s.shown().helper == FreedvHelper::Ready);
    drop(s);
    all_gone();
}

/// How loud the voice is, for each 40 ms, of a station that the sound card gives with this level on the RX
/// Level meter. The receiver's own steps in a time of the test's.
fn voice_at(meter: f32, over: &[f32]) -> Vec<f32> {
    levels(&voice_after(meter, over, 0..0).0)
}

fn levels(heard: &[f32]) -> Vec<f32> {
    let level = |some: &[f32]| dbfs(power(some));
    heard.chunks(CARD_TICK * 2).map(level).collect()
}

/// The same when the receiver stands still during these ticks, and how much of the radio's audio was lost
/// by that.
fn voice_after(meter: f32, over: &[f32], stands: std::ops::Range<usize>) -> (Vec<f32>, Duration) {
    let size = 10f32.powf((meter - METER_DB) / 20.0) / power(over).sqrt();
    let mut e = engine();
    e.select_freedv(true);
    e.freedv_tick();
    let link = e.freedv_link();
    assert!(link.want().listen);
    let audio = Arc::new(ReceiveAudioFeed::default());
    let source = crate::receive_audio::ReceiveSource {
        epoch: 1,
        rate: CARD_RATE,
    };
    audio.replace_source(Some(source));
    let mut s = Speaker::new();
    s.feed.set_active(true);
    let speaker = Arc::new(Mutex::new(Some(s.feed.clone())));
    let mut rx = Receiver::new(start(), link, audio.clone(), speaker);
    let begin = Instant::now();
    while rx.proc.report().helper != Helper::Ready {
        assert!(begin.elapsed() < PATIENCE, "{:?}", rx.proc.report());
        std::thread::sleep(Duration::from_millis(5));
    }
    let mut heard = Vec::new();
    for (n, tick) in over.chunks_exact(CARD_TICK).enumerate() {
        let now = begin + TICK * n as u32;
        // A card of 16 bits.
        let tick: Vec<f32> = tick
            .iter()
            .map(|x| (x * size * 32_768.0).round() / 32_768.0)
            .collect();
        audio.publish(source, now, &tick);
        if stands.contains(&n) {
            heard.extend(s.heard());
            continue;
        }
        // The next step takes the answers. All of them have to be there: no clock waits for the program
        // here, so one that is behind stays behind, and the speaker skips voice long after the loss, when
        // it catches up a little.
        for now in [now, now + POLL] {
            rx.step(now, ZERO);
            let asked = Instant::now();
            while unanswered(&rx.proc) > 0 {
                assert!(asked.elapsed() < PATIENCE, "no answer");
                std::thread::sleep(Duration::from_micros(200));
            }
        }
        heard.extend(s.heard());
    }
    // A minute has gone by: the line for the diagnostic file.
    rx.step(begin + LINE, ZERO);
    (heard, audio.lost())
}

/// Audio that is lost on its way costs itself and a moment more, not the next seconds of the voice: with
/// an odd number of the signal's 20 ms symbols gone, the program pairs the wrong ones and does not notice.
#[test]
fn lost_audio_costs_no_more_than_itself() {
    let _alone = ALONE.lock().unwrap_or_else(|e| e.into_inner());
    PROGRAM.get_or_init(program);
    if !cfg!(all(target_arch = "x86_64", target_env = "gnu")) {
        return;
    }
    let over = station("W1AW", &speech(20));
    let (good, lost) = voice_after(60.0, &over, 0..0);
    assert_eq!(lost, Duration::ZERO);
    let from = 8 * 50;
    // The last two are more than is made up for with silence.
    for pieces in [1, 2, 3, 50, 51, 101] {
        // The feed keeps ten pieces, and the one that ends the stand comes on top.
        let stands = from..from + 9 + pieces;
        let (heard, lost) = voice_after(60.0, &over, stands.clone());
        assert_eq!(lost, PIECE_TIME * pieces as u32);
        // From 0.4 s after the stand to the end of the over. The speaker may be up to 0.4 s later or
        // sooner by then than without the stand.
        let from = CARD_TICK * stands.end;
        let good = levels(&good[from + CARD_TICK * 20..CARD_TICK * 19 * 50]);
        let voice = good.iter().filter(|x| **x > -40.0).count();
        let wrong = |late: usize| {
            let heard = levels(&heard[from + late * 240..]);
            let pairs = good.iter().zip(&heard);
            let far = |(a, b): &(&f32, &f32)| (*a - *b).abs() > 10.0 && a.max(**b) > -45.0;
            pairs.filter(far).count()
        };
        let wrong = (0..160).map(wrong).min().unwrap();
        eprintln!("{lost:?} lost: {} ms of voice wrong", wrong * 40);
        assert!(
            voice > 100 && wrong <= 2,
            "{lost:?} lost: {wrong} of {voice}"
        );
    }
    all_gone();
}

/// The voice of a good signal is whole however quiet the radio's audio is: at 30 dB on the meter, right for
/// FT8, most of it was missing.
#[test]
fn a_quiet_radio_gives_the_same_voice_as_a_loud_one() {
    let _alone = ALONE.lock().unwrap_or_else(|e| e.into_inner());
    PROGRAM.get_or_init(program);
    if !cfg!(all(target_arch = "x86_64", target_env = "gnu")) {
        return;
    }
    let dir = std::env::temp_dir().join(format!("nexus-radev2-{}", std::process::id()));
    tempo_core::applog::init(dir.join("diag"));
    let mut over = station("W1AW", &speech(12));
    // 15 dB over the noise in 3 kHz, all of which is 9 dB more in the 24 kHz here.
    let level = dbfs(power(&over)) + METER_DB;
    let noise = noise(level - 6.0, over.len());
    over.iter_mut().zip(noise).for_each(|(x, n)| *x += n);
    let good = voice_at(60.0, &over);
    let loud = good.iter().filter(|x| **x > -40.0).count();
    assert!(loud > 100, "{loud} pieces of voice");
    for meter in [24.0, 30.0, 36.0, 45.0, 75.0] {
        let voice = voice_at(meter, &over);
        let pairs = good.iter().zip(&voice);
        let missing = pairs
            .filter(|(a, b)| **a > -40.0 && **b < **a - 15.0)
            .count();
        eprintln!("{meter} dB: {missing} of {loud} missing");
        assert!(
            missing * 100 < loud,
            "{meter} dB: {missing} of {loud} missing"
        );
        // The file says how loud the radio's audio was.
        let says = |level: f32| format!("a station heard: receive level {level:.0} dB,");
        let begin = Instant::now();
        loop {
            let said = std::fs::read_to_string(dir.join("diag")).unwrap_or_default();
            if said.contains(&says(meter)) || said.contains(&says(meter - 1.0)) {
                break;
            }
            assert!(begin.elapsed() < PATIENCE, "{meter} dB: {said}");
            std::thread::sleep(Duration::from_millis(50));
        }
    }
    let _ = std::fs::remove_dir_all(&dir);
    all_gone();
}
