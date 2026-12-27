//! What the Open Spotting Network is told of a period the radio's sound did not come in for:
//! nothing. "Decoded, and found nothing" is a statement about the band, and a decoder given a
//! switched-off radio's silence finds nothing just as surely as on a dead band.
//!
//! These drive the real `RadioLoop::step` with the real FT8 decoder over a sound card that
//! delivers what each scene says, through the capture path's own fold and resampler, and read
//! what the heard record would send ([`tempo_app::osn_heard`]). No request is made.

use super::ft_midover::HeldWorker;
use super::*;
use tempo_app::osn::{Context, Osn, Switches};

/// A period start on the wall clock (a multiple of 15 s).
const T0: f64 = 1_800_000_000_000.0;
const PERIOD: f64 = 15_000.0;
/// The loop's tick in these runs, and the 12 kHz audio due in one.
const TICK: f64 = 100.0;
const CHUNK: usize = 1_200;
/// The periods of a run; the first is the start-up's and is not looked at.
const PERIODS: u64 = 4;
const SAMPLES: usize = PERIODS as usize * 180_000;
/// One step of a 16-bit sound card.
const LSB: f32 = 1.0 / 32_768.0;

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

/// One period of real FT8 off the air, in every period of the run, at `gain`.
fn stations(gain: f32) -> Vec<f32> {
    let one = super::stale_audio::fixture();
    (0..SAMPLES)
        .map(|i| (one.get(i % 180_000).copied().unwrap_or(0.0) * gain / LSB).round() * LSB)
        .collect()
}

/// What the card hands over in the tick at `ms` of the run, of the `due` samples.
type Delivery = fn(ms: f64, due: &[f32]) -> Vec<f32>;

fn all_of_it(_: f64, due: &[f32]) -> Vec<f32> {
    due.to_vec()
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
    let audio = &scene.audio;
    let mut rig = if scene.cat_gone {
        Rig::rigctld(&format!("127.0.0.1:{}", refused_port()))
    } else {
        Rig::vox()
    };
    let engine = wsjt_engine(Tier::Ft8);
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
        mode: "FT8".into(),
        ..Context::default()
    });
    {
        let mut e = engine.lock().unwrap();
        e.set_frequency(14.074, "20m", "USB");
        e.set_osn(osn.clone());
    }
    let mut backend = MockBackend::new();
    let mut state = loop_state();
    let worker = HeldWorker::install(&mut state);
    let dead = format!("127.0.0.1:{}", refused_port());
    let mut reopen_rig = move |_: &Transport, _: bool| -> RigOpen {
        (
            Rig::rigctld(&dead),
            None,
            CatProbe::status(Some(false), "no answer"),
        )
    };
    let mut reopen_audio = mock_reopen_audio();
    let sinks = no_sinks();
    let mut station = StationSinks::new();
    // One tick past the last boundary, which decodes and tells the last period.
    let ticks = PERIODS as usize * (PERIOD / TICK) as usize + 5;
    for k in 0..ticks {
        let ms = k as f64 * TICK;
        let from = (k * CHUNK).min(audio.len());
        let due = &audio[from..(from + CHUNK).min(audio.len())];
        backend.queue_capture((scene.delivery)(ms, due));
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
        // A busy decoder's early pass ends just before the boundary, which then finds the decoder
        // free and the period's full pass not run.
        let into = ms % PERIOD;
        if scene.busy && (11_000.0..14_900.0).contains(&into) {
            continue;
        }
        while let Some(r) = worker.try_decode() {
            worker.land(r);
            if scene.busy && into >= 14_900.0 {
                break;
            }
            step(now + 1.0, &mut backend, &mut state);
        }
    }
    let end = (T0 + PERIODS as f64 * PERIOD) as u64 / 1000;
    let batches = osn.lock().unwrap().heard_tick(end + 60);
    let mut periods = vec![None; PERIODS as usize];
    for line in tempo_app::osn_heard::lines(batches) {
        let b: serde_json::Value = serde_json::from_str(&line).unwrap();
        for s in b["slots"].as_array().unwrap() {
            let p = (s["t"].as_f64().unwrap() * 1000.0 - T0) / PERIOD;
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
    /// The radio's CAT does not answer.
    cat_gone: bool,
    /// The decoder is busy at the full pass's moment, so the period is decoded at its boundary.
    busy: bool,
}

fn scene(name: &'static str, audio: Vec<f32>, delivery: Delivery) -> Scene {
    Scene {
        name,
        audio,
        delivery,
        cat_gone: false,
        busy: false,
    }
}

/// Runs each scene, prints its row (what is told, and what is known of the sound), and returns the
/// scenes where it is not `told` in every period.
fn wrong(scenes: Vec<Scene>, want: impl Fn(&Option<usize>) -> bool) -> Vec<String> {
    let mut wrong = Vec::new();
    for s in scenes {
        let t = told(&s);
        let one = &s.audio[180_000..360_000];
        let peak = one.iter().fold(0.0f32, |a, x| a.max(x.abs()));
        let rms = (one.iter().map(|x| x * x).sum::<f32>() / one.len() as f32).sqrt();
        println!(
            "{} | told {:?} | peak {:.1} dBFS, rms {:.2} steps | cat {:?} | error {:?}",
            s.name,
            t.decodes(),
            20.0 * peak.max(1e-12).log10(),
            rms / LSB,
            t.cat_ok,
            t.error,
        );
        if s.cat_gone {
            assert_eq!(t.cat_ok, Some(false), "{}: premise", s.name);
        }
        if !t.decodes().iter().all(&want) {
            wrong.push(format!("{}: {:?}", s.name, t.decodes()));
        }
    }
    wrong
}

/// Whether `ms` of the run is before `at` ms into its period.
fn before(ms: f64, at: f64) -> bool {
    ms % PERIOD < at
}

/// NO SOUND, NO WORD OF IT. Every way the radio's sound can be missing for a period, whole or in
/// part: nothing is told for the period, where all of these but the first three used to be sent as
/// a quiet band.
#[test]
fn a_period_without_the_radios_sound_is_not_told() {
    let mut d = Dice(11);
    // Two lanes of a 16-bit codec's own dither, one step of triangular noise.
    let codec = card(48_000, |_| {
        let mut v = || (d.next() + d.next() - 1.0) * LSB;
        (v(), v())
    });
    // The same at the level measured on a squelched IC-9700: -99 dBFS peak at the tap.
    let peak = codec.iter().fold(0.0f32, |a, x| a.max(x.abs()));
    let ic9700 = codec.iter().map(|x| x / peak * 1.12e-5).collect();
    let ten_then_zeros = |ms: f64, due: &[f32]| match before(ms, 10_000.0) {
        true => due.to_vec(),
        false => vec![0.0; due.len()],
    };
    let scenes = vec![
        scene("the card gone", band(3.0), |ms, due| {
            if ms < PERIOD {
                due.to_vec()
            } else {
                Vec::new()
            }
        }),
        scene("half the samples lost", band(3.0), |ms, due| {
            if ms % 200.0 < 100.0 {
                due.to_vec()
            } else {
                Vec::new()
            }
        }),
        scene("10 s of sound, then no samples", band(3.0), |ms, due| {
            if before(ms, 10_000.0) {
                due.to_vec()
            } else {
                Vec::new()
            }
        }),
        scene("10 s of sound, then zeros", band(3.0), ten_then_zeros),
        scene("digital silence", vec![0.0; SAMPLES], all_of_it),
        scene("a frozen value", card(48_000, |_| (0.01, 0.01)), all_of_it),
        scene(
            "a frozen value at 44.1 kHz",
            card(44_100, |_| (0.2, 0.2)),
            all_of_it,
        ),
        scene("a codec's own dither", codec, all_of_it),
        scene("a squelched IC-9700", ic9700, all_of_it),
        Scene {
            cat_gone: true,
            ..scene("CAT gone, the card noisy", band(3.0), all_of_it)
        },
        Scene {
            cat_gone: true,
            busy: true,
            ..scene("the same, decoded at the boundary", band(3.0), all_of_it)
        },
    ];
    let wrong = wrong(scenes, Option::is_none);
    assert!(wrong.is_empty(), "told as a quiet band: {wrong:#?}");
}

/// A QUIET BAND IS STILL TOLD, down to half a step of the card's 16 bits, on one side of a stereo
/// card, and with a short dropout.
#[test]
fn a_quiet_band_is_told_as_one() {
    let mut d = Dice(13);
    let left = card(48_000, |_| (d.noise() * 3.0 * LSB, 0.0));
    let scenes = vec![
        scene("a quiet band", band(3.0), all_of_it),
        scene("one step of it", band(1.0), all_of_it),
        scene("half a step of it", band(0.5), all_of_it),
        scene("on one side of the card", left, all_of_it),
        scene("0.8 s of zeros inside", band(3.0), |ms, due| {
            if (6_000.0..6_800.0).contains(&(ms % PERIOD)) {
                vec![0.0; due.len()]
            } else {
                due.to_vec()
            }
        }),
        Scene {
            busy: true,
            ..scene("decoded at the boundary", band(3.0), all_of_it)
        },
    ];
    let wrong = wrong(scenes, |n| *n == Some(0));
    assert!(wrong.is_empty(), "a quiet band not told as one: {wrong:#?}");
}

/// A PERIOD WITH DECODES ALWAYS GOES: at a level where only a few steps of the 16 bits move, which
/// is why no limit on loudness is used, and with the radio's CAT gone. (6 dB lower still, at 0.3 of a
/// step RMS, the decoder finds none of them: what the rule leaves out is quieter than that.)
#[test]
fn a_period_with_decodes_is_always_told() {
    let scenes = vec![
        scene("stations", stations(1.0), all_of_it),
        scene("stations 60 dB down", stations(1.0 / 1_000.0), all_of_it),
        Scene {
            cat_gone: true,
            ..scene("stations, CAT gone", stations(1.0), all_of_it)
        },
    ];
    let wrong = wrong(scenes, |n| n.is_some_and(|n| n > 0));
    assert!(
        wrong.is_empty(),
        "a period with decodes not told: {wrong:#?}"
    );
}
