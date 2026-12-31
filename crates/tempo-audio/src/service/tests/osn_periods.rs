//! What the Open Spotting Network is told of a period the radio's sound did not come in for:
//! nothing. "Decoded, and found nothing" is a statement about the band, and a decoder given a
//! switched-off radio's silence finds nothing just as surely as on a dead band. Nor is an empty
//! period told that was decoded under another screen, or in which the radio said it was
//! transmitting without Nexus.
//!
//! These drive the real `RadioLoop::step` with the real decoder, every scene in FT8 with the
//! standard and the JTDX-style decoder (each has its own moment for the full pass) and in FT4
//! (whose only pass runs at 6.048 s of the 7.5 s and leaves a fifth of its frame empty), over a
//! sound card that delivers what each scene says, through the capture path's own fold and
//! resampler, and read what the heard record would send ([`tempo_app::osn_heard`]). No request is
//! made.

use super::ft_midover::HeldWorker;
use super::*;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering::SeqCst};
use tempo_app::osn::{Context, Osn, Switches};
use tempo_app::settings::DecoderStyle;

/// A period start on the wall clock (a multiple of 15 s).
const T0: f64 = 1_800_000_000_000.0;
/// The loop's tick in these runs, and the 12 kHz audio due in one.
const TICK: f64 = 100.0;
const CHUNK: usize = 1_200;
/// The periods of a run; the first is the start-up's and is not looked at.
const PERIODS: usize = 4;
/// The run's audio, as long as FT8's: an FT4 run uses its first half.
const SAMPLES: usize = PERIODS * 180_000;
/// One step of a 16-bit sound card.
const LSB: f32 = 1.0 / 32_768.0;

/// The two modes the record knows, FT8 with each of its decoders, and the moments of the period the scenes are made of.
#[derive(Clone, Copy)]
struct Mode {
    tier: Tier,
    style: DecoderStyle,
    name: &'static str,
    dial_mhz: f64,
    /// The period, in ms.
    period: f64,
    /// Where a sound that stops inside the period stops: well short of the full pass.
    cut: f64,
    /// The gain that leaves the recording's stations about 0.65 of a 16-bit step RMS.
    faint: f32,
}

const FT8: Mode = Mode {
    tier: Tier::Ft8,
    style: DecoderStyle::Standard,
    name: "FT8",
    dial_mhz: 14.074,
    period: 15_000.0,
    cut: 10_000.0,
    faint: 1e-3,
};
const FT8_JTDX: Mode = Mode {
    style: DecoderStyle::Jtdx,
    name: "FT8 JTDX-style",
    ..FT8
};
const FT4: Mode = Mode {
    tier: Tier::Ft4,
    style: DecoderStyle::Standard,
    name: "FT4",
    dial_mhz: 14.080,
    period: 7_500.0,
    cut: 4_000.0,
    faint: 5e-3,
};

impl Mode {
    /// The samples of a period.
    fn samples(&self) -> usize {
        (self.period * 12.0) as usize
    }
}

/// Uniform in 0..1, the same on every run.
struct Dice(u64);
impl Dice {
    fn next(&mut self) -> f32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 40) as f32 / (1u64 << 24) as f32
    }
    /// Noise of standard deviation 1.
    fn noise(&mut self) -> f32 {
        ((0..12).map(|_| self.next()).sum::<f32>()) - 6.0
    }
}

/// A 16-bit stereo card at `rate` handing over `(left, right)`, in volts of full scale, for the
/// whole run: quantised, folded to mono as the capture callback does, resampled to 12 kHz.
fn card(rate: u32, mut lanes: impl FnMut(usize) -> (f32, f32)) -> Vec<f32> {
    let n = SAMPLES / 12_000 * rate as usize + 4_096;
    let q = |v: f32| (v / LSB).round() * LSB;
    let mono: Vec<f32> = (0..n)
        .map(|i| {
            let (l, r) = lanes(i);
            (q(l) + q(r)) / 2.0
        })
        .collect();
    let mut out = tempo_codec::capture_resample::CaptureResampler::new(rate, 12_000).process(&mono);
    out.truncate(SAMPLES);
    out
}

/// The same noise on both lanes, `lsb` steps of standard deviation before the card's rounding.
fn band(lsb: f32) -> Vec<f32> {
    let mut d = Dice(7);
    card(48_000, |_| {
        let v = d.noise() * lsb * LSB;
        (v, v)
    })
}

/// One period of `mode` off the air, in every period of the run, at `gain`.
fn stations(mode: Mode, gain: f32) -> Vec<f32> {
    let one = super::stale_audio::recording(match mode.tier {
        Tier::Ft4 => "ft4/tests/fixtures/ft4_sample.wav",
        _ => "ft8/tests/fixtures/ft8_sample.wav",
    });
    (0..SAMPLES)
        .map(|i| one.get(i % mode.samples()).copied().unwrap_or(0.0))
        .map(|x| (x * gain / LSB).round() * LSB)
        .collect()
}

/// What the card hands over in the tick at `into` ms of period `p` of the run, of the `due`
/// samples.
type Delivery = fn(mode: Mode, p: usize, into: f64, due: &[f32]) -> Vec<f32>;

fn all_of_it(_: Mode, _: usize, _: f64, due: &[f32]) -> Vec<f32> {
    due.to_vec()
}

/// What the radio's CAT goes over.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Link {
    /// A serial port, through Nexus's own rigctld.
    Serial,
    /// Nexus's own client on a FlexRadio.
    Flex,
    /// An SDR program's TCI server.
    Tci,
}

/// The radio's connection as the scene has it set up, and what becomes of it.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Cat {
    /// VOX and no rig model: no CAT, by choice.
    None,
    /// No rig model, keying on the RTS line of a serial port that is not there.
    KeyingPortGone,
    /// CAT keying picked with no rig model.
    NoModel,
    /// CAT that never answered, from the start on.
    NeverAnswered(Link),
    /// CAT that answers for the first time 1 s into period 2, the radio switched on then.
    AnswersLater(Link),
    /// CAT that answers until the radio is switched off, 2 s into the run.
    Dropped,
    /// The same, and the reopen can only key the cable on the port (`open_serial_ptt`), whose line
    /// opens: healthy keying, no CAT.
    DroppedKeysAlone,
    /// CAT that answers throughout, and says the radio is keyed (its microphone, another program)
    /// from the first to the second moment of period 2, in ms.
    KeyedElsewhere(f64, f64),
}

/// A rigctld for a radio on `dial` Hz that says it is keyed while `keyed` is true, and counts how
/// often it said so.
fn keyed_rigctld(dial: u64, keyed: Arc<AtomicBool>, said: Arc<AtomicUsize>) -> String {
    use std::io::{BufRead, BufReader, Write};
    let listener = crate::stand_in::listen();
    let addr = listener.local_addr().unwrap().to_string();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(stream) = stream else { return };
            let Ok(mut out) = stream.try_clone() else {
                return;
            };
            for line in BufReader::new(stream).lines() {
                let Ok(line) = line else { break };
                let reply = match line.trim() {
                    "f" => format!("{dial}\n"),
                    "m" => "USB\n2400\n".to_string(),
                    "t" if keyed.load(SeqCst) => {
                        said.fetch_add(1, SeqCst);
                        "1\n".to_string()
                    }
                    "t" => "0\n".to_string(),
                    _ => "RPRT 0\n".to_string(),
                };
                if out.write_all(reply.as_bytes()).is_err() {
                    break;
                }
            }
        }
    });
    addr
}

struct Told {
    /// Period of the run → what the record sends for it (`None`: nothing).
    periods: Vec<Option<serde_json::Value>>,
    cat_ok: Option<bool>,
    error: Option<tempo_app::dto::AudioErrorKind>,
}

impl Told {
    /// Decodes sent per period after the first; `None` where nothing is said of the period.
    fn decodes(&self) -> Vec<Option<usize>> {
        self.periods[1..]
            .iter()
            .map(|p| p.as_ref().map(|s| s["dec"].as_array().map_or(0, Vec::len)))
            .collect()
    }
}

/// Runs the loop over `scene`, and reads what the record then sends.
fn told(scene: &Scene) -> Told {
    let (audio, mode, cat) = (&scene.audio, scene.mode, scene.cat);
    let engine = wsjt_engine(mode.tier);
    let osn = Osn::shared("1.2.3");
    osn.lock().unwrap().configure(Context {
        switches: Switches {
            take_part: true,
            show_scores: false,
            heard: true,
        },
        call: "W9XYZ".into(),
        grid: "EN37".into(),
        band: Some("20m".into()),
        mode: match mode.tier {
            Tier::Ft4 => "FT4",
            _ => "FT8",
        }
        .into(),
        ..Context::default()
    });
    {
        let mut e = engine.lock().unwrap();
        let mut st = e.settings().clone();
        st.ft8_decoder = mode.style;
        match cat {
            Cat::None => {}
            Cat::KeyingPortGone => {
                st.ptt_method = "rts".into();
                st.serial_port = "/dev/nexus-no-such-port".into();
            }
            Cat::NoModel => st.ptt_method = "cat".into(),
            Cat::NeverAnswered(Link::Flex) | Cat::AnswersLater(Link::Flex) => {
                st.ptt_method = "cat".into();
                st.rig_model = 2036;
                st.rig_conn = "network".into();
                st.rig_addr = "127.0.0.1:5002".into();
                st.flex_native_cat = true;
                st.flex_radio_ip = "127.0.0.1".into();
            }
            Cat::NeverAnswered(Link::Tci) | Cat::AnswersLater(Link::Tci) => {
                st.ptt_method = "cat".into();
                st.rig_model = 7;
                st.rig_conn = "tci".into();
                st.tci_host = "127.0.0.1".into();
            }
            Cat::NeverAnswered(Link::Serial)
            | Cat::AnswersLater(Link::Serial)
            | Cat::Dropped
            | Cat::DroppedKeysAlone
            | Cat::KeyedElsewhere(..) => {
                st.ptt_method = "cat".into();
                st.rig_model = 1035;
                // A port that is there, or the loop waits for it to come back before it reopens.
                st.serial_port = "/dev/null".into();
            }
        }
        e.apply_settings(st);
        e.set_frequency(mode.dial_mhz, "20m", "USB");
        e.set_osn(osn.clone());
    }
    let mut rig = Rig::vox();
    let mut backend = MockBackend::new();
    let mut state = loop_state();
    let worker = HeldWorker::install(&mut state);
    let on = Arc::new(std::sync::atomic::AtomicBool::new(!matches!(
        cat,
        Cat::NeverAnswered(_) | Cat::AnswersLater(_)
    )));
    let dial = (mode.dial_mhz * 1e6).round() as u64;
    let (keyed, said_keyed) = (Arc::new(AtomicBool::new(false)), Arc::default());
    let radio = match cat {
        Cat::KeyedElsewhere(..) => keyed_rigctld(dial, keyed.clone(), Arc::clone(&said_keyed)),
        _ => switchable_rigctld(on.clone(), dial).0,
    };
    let on_air = on.clone();
    let mut reopen_rig = move |t: &Transport, coexist: bool| -> RigOpen {
        if !t.cat_available() {
            return open_rig(t, coexist);
        }
        let answers = on_air.load(std::sync::atomic::Ordering::SeqCst);
        if !answers && cat == Cat::DroppedKeysAlone {
            return (Rig::vox(), None, CatProbe::status(Some(true), "keying"));
        }
        let rig = Rig::rigctld(&radio);
        (rig, None, CatProbe::status(Some(answers), ""))
    };
    let mut reopen_audio = mock_reopen_audio();
    let sinks = no_sinks();
    let mut station = StationSinks::new();
    // One tick past the last boundary, which decodes and tells the last period.
    let ticks = PERIODS * (mode.period / TICK) as usize + 5;
    for k in 0..ticks {
        let ms = k as f64 * TICK;
        let (p, into) = ((ms / mode.period) as usize, ms % mode.period);
        if ms == 2_000.0 && matches!(cat, Cat::Dropped | Cat::DroppedKeysAlone) {
            on.store(false, std::sync::atomic::Ordering::SeqCst);
        }
        // Switched on, and read at the next poll without waiting the retry's back-off out.
        if ms == 2.0 * mode.period + 1_000.0 && matches!(cat, Cat::AnswersLater(_)) {
            on.store(true, std::sync::atomic::Ordering::SeqCst);
            state.cat_retry_at = 0.0;
        }
        // The reopen a long enough silence earns, without waiting that silence out.
        if ms == 6_000.0 && cat == Cat::DroppedKeysAlone {
            state.cat_dead_probes = CAT_DEAD_PROBES_BEFORE_REBUILD;
            state.cat_rebuild_at = 0.0;
        }
        if let Cat::KeyedElsewhere(from, to) = cat {
            keyed.store(p == 2 && (from..to).contains(&into), SeqCst);
        }
        if ms == 0.0 {
            (scene.at_start)(&mut engine.lock().unwrap());
        }
        let from = (k * CHUNK).min(audio.len());
        let due = &audio[from..(from + CHUNK).min(audio.len())];
        backend.queue_capture((scene.delivery)(mode, p, into, due));
        if scene.emptied && into == mode.cut {
            state.rx.clear();
        }
        let mut step = |now: f64, backend: &mut MockBackend, state: &mut RadioLoop| {
            state
                .step(
                    &engine,
                    backend,
                    &mut rig,
                    &sinks,
                    now,
                    &mut reopen_audio,
                    &mut reopen_rig,
                    &mut station,
                )
                .unwrap();
        };
        let now = T0 + ms + 50.0;
        step(now, &mut backend, &mut state);
        // A busy decoder's pass ends just before the next period does, so each boundary finds the
        // decoder free and the period's full pass not run.
        let ends = p == PERIODS || (p > 0 && into == mode.period - TICK);
        if scene.busy && !ends {
            continue;
        }
        while let Some(r) = worker.try_decode() {
            worker.land(r);
            if scene.busy && p < PERIODS {
                break;
            }
            step(now + 1.0, &mut backend, &mut state);
        }
    }
    if scene.busy {
        let second = (T0 / mode.period) as u64 + 1;
        let full = state.full_done_slot;
        assert!(full.is_none_or(|s| s < second), "{}: premise", scene.name);
    }
    if matches!(cat, Cat::KeyedElsewhere(..)) {
        let n = said_keyed.load(SeqCst);
        assert!(n > 0, "{}: premise, the loop read the key", scene.name);
    }
    let end = (T0 + PERIODS as f64 * mode.period) as u64 / 1000;
    let batches = osn.lock().unwrap().heard_tick(end + 60);
    let mut periods = vec![None; PERIODS];
    for line in tempo_app::osn_heard::lines(batches) {
        println!("SENT {} {}: {line}", mode.name, scene.name);
        let b: serde_json::Value = serde_json::from_str(&line).unwrap();
        for s in b["slots"].as_array().unwrap() {
            let p = (s["t"].as_f64().unwrap() * 1000.0 - T0) / mode.period;
            periods[p as usize] = Some(s.clone());
        }
    }
    let error = engine.lock().unwrap().audio_error_kind();
    Told {
        periods,
        cat_ok: state.cat_ok,
        error,
    }
}

/// One way the sound can come in, or fail to.
struct Scene {
    name: &'static str,
    audio: Vec<f32>,
    delivery: Delivery,
    mode: Mode,
    cat: Cat,
    /// The ring is emptied inside every period, as a reopened sound card empties it.
    emptied: bool,
    /// The decoder is busy at the full pass's moment, so a period is decoded at its boundary.
    busy: bool,
    /// What the operator does as the run starts.
    at_start: fn(&mut Engine),
}

fn scene(mode: Mode, name: &'static str, audio: Vec<f32>, delivery: Delivery) -> Scene {
    Scene {
        name,
        audio,
        delivery,
        mode,
        cat: Cat::None,
        emptied: false,
        busy: false,
        at_start: |_| {},
    }
}

/// Runs each scene, prints its row (what is told, and what is known of the sound), and returns the
/// scenes where it is not `told` in every period.
fn wrong(scenes: Vec<Scene>, want: impl Fn(&Option<usize>) -> bool) -> Vec<String> {
    let mut wrong = Vec::new();
    for s in scenes {
        let t = told(&s);
        let one = &s.audio[s.mode.samples()..2 * s.mode.samples()];
        let peak = one.iter().fold(0.0f32, |a, x| a.max(x.abs()));
        let rms = (one.iter().map(|x| x * x).sum::<f32>() / one.len() as f32).sqrt();
        println!(
            "{} {} | told {:?} | peak {:.1} dBFS, rms {:.2} steps | cat {:?} | error {:?}",
            s.mode.name,
            s.name,
            t.decodes(),
            20.0 * peak.max(1e-12).log10(),
            rms / LSB,
            t.cat_ok,
            t.error,
        );
        let cat_ok = match s.cat {
            Cat::None => None,
            Cat::DroppedKeysAlone | Cat::AnswersLater(_) | Cat::KeyedElsewhere(..) => Some(true),
            _ => Some(false),
        };
        assert_eq!(t.cat_ok, cat_ok, "{}: premise", s.name);
        if !t.decodes().iter().all(&want) {
            wrong.push(format!("{} {}: {:?}", s.mode.name, s.name, t.decodes()));
        }
    }
    wrong
}

/// NO SOUND, NO WORD OF IT. Every way the radio's sound can be missing for a period, whole or in
/// part, or be known not to be the radio's: nothing is told for the period.
fn without_the_radios_sound(mode: Mode) {
    let mut d = Dice(11);
    // Two lanes of a 16-bit codec's own dither, one step of triangular noise.
    let codec = card(48_000, |_| {
        let mut v = || (d.next() + d.next() - 1.0) * LSB;
        (v(), v())
    });
    // The same at the level measured on a squelched IC-9700: -99 dBFS peak at the tap.
    let peak = codec.iter().fold(0.0f32, |a, x| a.max(x.abs()));
    let ic9700 = codec.iter().map(|x| x / peak * 1.12e-5).collect();
    let still = |rate, v: f32| card(rate, move |_| (v, v));
    let cat = |cat, name| Scene {
        cat,
        ..scene(mode, name, band(3.0), all_of_it)
    };
    let scenes = vec![
        scene(mode, "the card gone", band(3.0), |_, p, _, due| match p {
            0 => due.to_vec(),
            _ => Vec::new(),
        }),
        scene(
            mode,
            "half the samples lost",
            band(3.0),
            |_, _, into, due| match into % 200.0 < 100.0 {
                true => due.to_vec(),
                false => Vec::new(),
            },
        ),
        scene(
            mode,
            "sound, then no samples",
            band(3.0),
            |m, _, into, due| match into < m.cut {
                true => due.to_vec(),
                false => Vec::new(),
            },
        ),
        scene(
            mode,
            "sound, then zeros",
            band(3.0),
            |m, _, into, due| match into < m.cut {
                true => due.to_vec(),
                false => vec![0.0; due.len()],
            },
        ),
        Scene {
            emptied: true,
            ..scene(mode, "the ring emptied inside", band(3.0), all_of_it)
        },
        scene(mode, "digital silence", vec![0.0; SAMPLES], all_of_it),
        scene(mode, "a frozen value", still(48_000, 0.01), all_of_it),
        scene(mode, "frozen at 44.1 kHz", still(44_100, 0.2), all_of_it),
        scene(mode, "a codec's own dither", codec, all_of_it),
        scene(mode, "a squelched IC-9700", ic9700, all_of_it),
        cat(Cat::Dropped, "CAT dropped, the card noisy"),
        Scene {
            busy: true,
            ..cat(Cat::Dropped, "the same, decoded at the boundary")
        },
        cat(Cat::DroppedKeysAlone, "CAT dropped, the cable still keys"),
        cat(Cat::NeverAnswered(Link::Serial), "CAT never answered"),
        Scene {
            busy: true,
            ..cat(
                Cat::NeverAnswered(Link::Serial),
                "the same, decoded at the boundary",
            )
        },
        cat(Cat::NeverAnswered(Link::Flex), "a Flex never answered"),
        cat(Cat::NeverAnswered(Link::Tci), "TCI never answered"),
    ];
    let wrong = wrong(scenes, Option::is_none);
    assert!(wrong.is_empty(), "told as a quiet band: {wrong:#?}");
}

/// In a process of its own. WSJT-X's standard decoder keeps the stations of the last periods in one
/// table for the whole process and tries each again 30 s later: a station another test decoded was
/// "heard" again in this one's frozen sound, on a computer busy enough that a scene outlasts the
/// 22.5 s for which such lines are hidden after a mode switch.
#[test]
fn an_ft8_period_without_the_radios_sound_is_not_told() {
    const CHILD: &str = "NEXUS_TEST_OSN_PERIODS_ALONE";
    if std::env::var_os(CHILD).is_some() {
        return without_the_radios_sound(FT8);
    }
    let me = format!(
        "{}::an_ft8_period_without_the_radios_sound_is_not_told",
        module_path!().split_once("::").map_or("", |(_, rest)| rest)
    );
    let out = tempo_core::process::command(std::env::current_exe().expect("test binary"))
        .args([me.as_str(), "--exact", "--test-threads=1"])
        .env(CHILD, "1")
        .output()
        .expect("run the child");
    let shown = format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(
        shown.contains("1 passed"),
        "control: the child passed no test, so it proved nothing:\n{shown}"
    );
    assert!(out.status.success(), "the child failed:\n{shown}");
}

#[test]
fn a_jtdx_style_ft8_period_without_the_radios_sound_is_not_told() {
    without_the_radios_sound(FT8_JTDX);
}

#[test]
fn an_ft4_period_without_the_radios_sound_is_not_told() {
    without_the_radios_sound(FT4);
}

/// A QUIET BAND IS STILL TOLD, down to half a step of the card's 16 bits, on one side of a stereo
/// card, on a card with a DC offset, with a short dropout, and on a radio with no CAT set up.
fn a_quiet_band(mode: Mode) {
    let mut d = Dice(13);
    let left = card(48_000, |_| (d.noise() * 3.0 * LSB, 0.0));
    let offset = card(48_000, |_| {
        let v = 0.03 + d.noise() * LSB;
        (v, v)
    });
    let cat = |cat, name| Scene {
        cat,
        ..scene(mode, name, band(3.0), all_of_it)
    };
    let scenes = vec![
        scene(mode, "a quiet band", band(3.0), all_of_it),
        scene(mode, "one step of it", band(1.0), all_of_it),
        scene(mode, "half a step of it", band(0.5), all_of_it),
        scene(mode, "on one side of the card", left, all_of_it),
        scene(mode, "on a DC offset of 3 %", offset, all_of_it),
        scene(
            mode,
            "0.8 s of zeros inside",
            band(3.0),
            |_, _, into, due| match (2_000.0..2_800.0).contains(&into) {
                true => vec![0.0; due.len()],
                false => due.to_vec(),
            },
        ),
        scene(mode, "0.8 s late", band(3.0), |_, _, into, due| {
            match into < 800.0 {
                true => Vec::new(),
                false => due.to_vec(),
            }
        }),
        Scene {
            busy: true,
            ..scene(mode, "decoded at the boundary", band(3.0), all_of_it)
        },
        cat(Cat::KeyingPortGone, "no CAT, the keying port gone"),
        cat(Cat::NoModel, "CAT keying with no radio model"),
    ];
    let wrong = wrong(scenes, |n| *n == Some(0));
    assert!(wrong.is_empty(), "a quiet band not told as one: {wrong:#?}");
}

#[test]
fn a_quiet_ft8_band_is_told_as_one() {
    a_quiet_band(FT8);
}

#[test]
fn a_quiet_jtdx_style_ft8_band_is_told_as_one() {
    a_quiet_band(FT8_JTDX);
}

#[test]
fn a_quiet_ft4_band_is_told_as_one() {
    a_quiet_band(FT4);
}

/// CAT ANSWERS FOR THE FIRST TIME WHILE NEXUS RUNS: a quiet band is told from then on, and not
/// before.
#[test]
fn a_quiet_band_is_told_once_cat_answers() {
    let mut wrong = Vec::new();
    for mode in [FT8, FT8_JTDX, FT4] {
        for link in [Link::Serial, Link::Flex, Link::Tci] {
            let t = told(&Scene {
                cat: Cat::AnswersLater(link),
                ..scene(mode, "CAT answers later", band(3.0), all_of_it)
            });
            println!("{} {link:?} | told {:?}", mode.name, t.decodes());
            assert_eq!(t.cat_ok, Some(true), "{link:?}: premise");
            if t.decodes() != [None, Some(0), Some(0)] {
                wrong.push(format!("{} {link:?}: {:?}", mode.name, t.decodes()));
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// A PERIOD WITH DECODES ALWAYS GOES: at a level where only a few steps of the 16 bits move, which
/// is why no limit on loudness is used, and with the radio's CAT dropped or never answered. (6 dB lower still, at 0.3
/// of a step RMS, the FT8 decoder finds none of them: what the rule leaves out is quieter than
/// that.)
fn with_decodes(mode: Mode) {
    let scenes = vec![
        scene(mode, "stations", stations(mode, 1.0), all_of_it),
        scene(
            mode,
            "faint stations",
            stations(mode, mode.faint),
            all_of_it,
        ),
        Scene {
            cat: Cat::Dropped,
            ..scene(
                mode,
                "stations, CAT dropped",
                stations(mode, 1.0),
                all_of_it,
            )
        },
        Scene {
            cat: Cat::NeverAnswered(Link::Serial),
            ..scene(
                mode,
                "stations, CAT never answered",
                stations(mode, 1.0),
                all_of_it,
            )
        },
    ];
    let wrong = wrong(scenes, |n| n.is_some_and(|n| n > 0));
    assert!(
        wrong.is_empty(),
        "a period with decodes not told: {wrong:#?}"
    );
}

#[test]
fn an_ft8_period_with_decodes_is_always_told() {
    with_decodes(FT8);
}

#[test]
fn a_jtdx_style_ft8_period_with_decodes_is_always_told() {
    with_decodes(FT8_JTDX);
}

#[test]
fn an_ft4_period_with_decodes_is_always_told() {
    with_decodes(FT4);
}

/// EACH CONNECTION'S CAT ANSWERS FOR ITSELF: after the operator changed the connection, or switched
/// to another radio, the answers of the one before say nothing of this one. CONTROL: a reopen of the
/// same connection, as a silent link earns, forgets nothing; and a radio with no CAT set up is
/// never held to have lost it.
#[test]
fn another_connections_cat_answer_is_not_this_ones() {
    let engine = wsjt_engine(Tier::Ft8);
    let set = |model: u32| {
        let mut e = engine.lock().unwrap();
        let mut st = e.settings().clone();
        st.ptt_method = "cat".into();
        st.rig_model = model;
        st.serial_port = "/dev/null".into();
        e.apply_settings(st);
    };
    let on = Arc::new(std::sync::atomic::AtomicBool::new(true));
    let (radio, _) = switchable_rigctld(on.clone(), 14_074_000);
    let (mut rig, mut backend, mut state) = (Rig::vox(), MockBackend::new(), loop_state());
    let (sinks, mut station) = (no_sinks(), StationSinks::new());
    let mut run = |state: &mut RadioLoop, from: f64| -> bool {
        for k in 0..40 {
            let answers = on.load(std::sync::atomic::Ordering::SeqCst);
            state
                .step(
                    &engine,
                    &mut backend,
                    &mut rig,
                    &sinks,
                    T0 + from + f64::from(k) * TICK,
                    &mut mock_reopen_audio(),
                    &mut |_: &Transport, _: bool| -> RigOpen {
                        let probe = CatProbe::status(Some(answers), "");
                        (Rig::rigctld(&radio), None, probe)
                    },
                    &mut station,
                )
                .unwrap();
        }
        state.audio_source_unknown(&rig)
    };
    set(1035);
    assert!(!run(&mut state, 0.0), "the radio answers");
    on.store(false, std::sync::atomic::Ordering::SeqCst);
    assert!(run(&mut state, 5_000.0), "its CAT dropped");
    state.cat_dead_probes = CAT_DEAD_PROBES_BEFORE_REBUILD;
    state.cat_rebuild_at = 0.0;
    assert!(run(&mut state, 10_000.0), "control: reopened, still silent");
    assert!(
        state.cat_dead_probes < CAT_DEAD_PROBES_BEFORE_REBUILD,
        "premise: it was reopened"
    );
    assert!(state.cat_answered, "the same connection has answered");
    set(3073);
    let unknown = run(&mut state, 15_000.0);
    assert!(!state.cat_answered, "another connection has not");
    assert!(unknown, "another radio, never answered");
    on.store(true, std::sync::atomic::Ordering::SeqCst);
    state.cat_retry_at = 0.0;
    assert!(!run(&mut state, 20_000.0), "it answers");
    state.reset_for_handoff();
    assert!(
        !state.cat_answered,
        "a radio switched to has answered nothing"
    );
    on.store(false, std::sync::atomic::Ordering::SeqCst);
    assert!(run(&mut state, 25_000.0), "nor does it answer");
    set(0);
    assert!(!run(&mut state, 30_000.0), "a radio with no CAT set up");
}

/// A name, and what the operator does as the run starts.
type Act = (&'static str, fn(&mut Engine));

/// ANOTHER SCREEN IN USE, or Single decode on: the FT8 or FT4 decoder runs on, and what it does not
/// find says nothing of the band. An empty period is left out; one with decodes goes.
#[test]
fn an_empty_period_decoded_for_another_screen_is_not_told() {
    let acts: [Act; 4] = [
        ("Phone", |e| e.set_operating_mode("phone", true)),
        ("CW", |e| e.set_operating_mode("cw", true)),
        ("RTTY", |e| e.set_operating_mode("rtty", true)),
        ("Single decode", |e| {
            let mut st = e.settings().clone();
            st.single_decode = true;
            e.apply_settings(st);
        }),
    ];
    let scenes = |audio: &dyn Fn(Mode) -> Vec<f32>, acts: &[Act]| {
        let mut all = Vec::new();
        for mode in [FT8, FT8_JTDX, FT4] {
            for &(name, at_start) in acts {
                all.push(Scene {
                    at_start,
                    ..scene(mode, name, audio(mode), all_of_it)
                });
            }
        }
        all
    };
    let empty = wrong(scenes(&|_| band(3.0), &acts), Option::is_none);
    let heard = wrong(scenes(&|m| stations(m, 1.0), &acts[..3]), |n| {
        n.is_some_and(|n| n > 0)
    });
    assert!(empty.is_empty(), "told as a quiet band: {empty:#?}");
    assert!(heard.is_empty(), "with decodes, not told: {heard:#?}");
}

/// THE RADIO SAID IT WAS TRANSMITTING, AND NOT FOR NEXUS (its microphone, another program): the
/// period is left out when it is empty, also when the key came after the period had been decoded.
/// The periods beside it go, and so does one with decodes.
#[test]
fn an_empty_period_the_radio_was_keyed_in_elsewhere_is_not_told() {
    let keyed = |mode, name, audio, from, to| Scene {
        cat: Cat::KeyedElsewhere(from, to),
        ..scene(mode, name, audio, all_of_it)
    };
    let mut wrong = Vec::new();
    for mode in [FT8, FT8_JTDX, FT4] {
        let most = mode.period - 2_000.0;
        for s in [
            keyed(mode, "keyed for most of it", band(3.0), 500.0, most),
            keyed(mode, "keyed for 1.2 s of it", band(3.0), 3_000.0, 4_200.0),
            Scene {
                busy: true,
                ..keyed(mode, "decoded at the boundary", band(3.0), 500.0, most)
            },
        ] {
            let t = told(&s).decodes();
            println!("{} {} | told {t:?}", mode.name, s.name);
            if t != [Some(0), None, Some(0)] {
                wrong.push(format!("{} {}: {t:?}", mode.name, s.name));
            }
        }
        let t = told(&keyed(mode, "stations", stations(mode, 1.0), 500.0, most)).decodes();
        println!("{} with decodes | told {t:?}", mode.name);
        if !t.iter().all(|n| n.is_some_and(|n| n > 0)) {
            wrong.push(format!("{} with decodes: {t:?}", mode.name));
        }
    }
    let late = keyed(FT4, "keyed after its pass", band(3.0), 6_250.0, 7_450.0);
    let t = told(&late).decodes();
    if t != [Some(0), None, Some(0)] {
        wrong.push(format!("FT4 keyed after its pass: {t:?}"));
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}
