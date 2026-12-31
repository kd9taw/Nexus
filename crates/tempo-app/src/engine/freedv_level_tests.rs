//! The operator's voice from the microphone to FreeDV's modem, through the engine: how loud it
//! arrives, that a pause stays quiet, that no peak is cut, and what the screen and the log say.
use super::super::freedv_key_tests::{cat, mic_on, station};
use super::super::Engine;
use super::*;
use crate::freedv_native::{FreedvHelper, FreedvNativeDto};
use crate::mic::{MicTick, PC_MIC};
use std::time::{Duration, Instant};

const RATE: usize = SPEECH_RATE as usize;
/// The samples the voice comes out late.
const DELAY: usize = WINDOW - 1;

/// In FreeDV with PTT held, on a radio that is not keyed yet.
fn pressed() -> Engine {
    let mut e = station(cat);
    mic_on(&mut e.settings);
    e.build_freedv_transmit_for_test();
    e.select_freedv(true);
    e.freedv_link().show(FreedvNativeDto {
        helper: FreedvHelper::Ready,
        ..Default::default()
    });
    e.set_ptt(true);
    assert!(e.freedv_over().is_some(), "premise: armed");
    e
}

/// The modem's speech for what the microphone brings, in ticks of 20 ms.
fn through(e: &mut Engine, mic: &[f32]) -> Vec<f32> {
    let mut out = vec![];
    for block in mic.chunks(RATE / 50) {
        e.push_pc_mic(block, Instant::now());
        let speech = e.freedv_speech().expect("the over goes on");
        let samples = speech.pieces.iter().flatten();
        out.extend(samples.map(|s| f32::from(*s) / 32_767.0));
    }
    out
}

fn dbfs(x: &[f32]) -> f32 {
    db(x.iter().map(|x| x * x).sum::<f32>() / x.len() as f32)
}

/// Even noise at `level` dBFS.
fn noise(secs: f32, level: f32) -> Vec<f32> {
    let mut seed = 0x2545_F491u32;
    let mut dice = || {
        seed ^= seed << 13;
        seed ^= seed >> 17;
        seed ^= seed << 5;
        seed as f32 / u32::MAX as f32 - 0.5
    };
    let n = (secs * RATE as f32) as usize;
    let loud = 10f32.powf(level / 20.0) * 12f32.sqrt();
    (0..n).map(|_| dice() * loud).collect()
}

/// A voice of `secs` whose syllables are at `level` dBFS: four a second, a breath every two seconds,
/// 140 Hz with its overtones.
fn voice(secs: f32, level: f32) -> Vec<f32> {
    let n = (secs * RATE as f32) as usize;
    let mut out: Vec<f32> = (0..n)
        .map(|i| {
            let t = i as f32 / RATE as f32;
            let tone = |k: f32| (std::f32::consts::TAU * 140.0 * k * t + k * k).sin() / k;
            let wave: f32 = (1..=12).map(|k| tone(k as f32)).sum();
            let syllable = (std::f32::consts::PI * 4.0 * t).sin().powi(2);
            let speaks = t % 2.0 < 1.6;
            wave * syllable * f32::from(u8::from(speaks))
        })
        .collect();
    let scale = 10f32.powf((level - spoken(&out)) / 20.0);
    out.iter_mut()
        .for_each(|x| *x = (*x * scale).clamp(-1.0, 1.0));
    out
}

/// The level of the parts with a voice in them.
fn spoken(x: &[f32]) -> f32 {
    let blocks: Vec<f32> = x.chunks(RATE / 50).map(dbfs).collect();
    let loudest = blocks.iter().copied().fold(f32::MIN, f32::max);
    let kept = blocks.iter().filter(|b| **b > loudest - 20.0);
    let powers: Vec<f32> = kept.map(|b| 10f32.powf(b / 10.0)).collect();
    db(powers.iter().sum::<f32>() / powers.len() as f32)
}

fn add(a: &[f32], b: &[f32]) -> Vec<f32> {
    a.iter().zip(b).map(|(a, b)| a + b).collect()
}

fn shown(e: &Engine) -> FreedvNativeDto {
    e.snapshot().freedv_native.unwrap()
}

/// From -45 to -14 dBFS the voice reaches the modem within 4 dB of FreeDV's own aim, in a quiet room
/// and in one with a fan. At -10 the 12 dB that FreeDV takes off as well leave it 5 over.
#[test]
fn a_quiet_and_a_loud_voice_reach_the_modem_at_one_level() {
    for room in [-90.0, -62.0] {
        for (level, within) in [
            (-45.0, 4.0),
            (-40.0, 4.0),
            (-30.0, 4.0),
            (-20.0, 4.0),
            (-14.0, 4.0),
            (-10.0, 5.5),
        ] {
            let mut e = pressed();
            let mic = add(&voice(14.0, level), &noise(14.0, room));
            let got = spoken(&through(&mut e, &mic)[6 * RATE..]);
            assert!(
                (got - AIM).abs() <= within,
                "{level} in a room of {room}: {got:.1} dBFS"
            );
        }
    }
}

/// A new over at the same microphone begins at the level of the last one. Another microphone's does
/// not.
#[test]
fn the_level_is_kept_for_the_next_over() {
    let mut e = pressed();
    through(&mut e, &voice(14.0, -40.0));
    let again = |e: &mut Engine| {
        e.set_ptt(false);
        e.set_ptt(true);
        spoken(&through(e, &voice(0.2, -40.0)))
    };
    let next = again(&mut e);
    assert!(next > -31.0, "the next over began at {next:.1} dBFS");
    e.set_ptt(false);
    e.settings.pc_mic_device = "Webcam".into();
    let other = again(&mut e);
    assert!(other < -37.0, "another microphone began at {other:.1} dBFS");
}

/// The room is no voice: not before the first word, not in a long pause, and not when it gets louder.
#[test]
fn a_pause_is_not_pumped_up() {
    for room in [-65.0, -50.0, -42.0] {
        let mut e = pressed();
        let mic = noise(20.0, room);
        let got = dbfs(&through(&mut e, &mic)[10 * RATE..]);
        assert!((got - room).abs() < 1.0, "a room of {room}: {got:.1}");
    }
    let mut e = pressed();
    let quiet = noise(12.0, -60.0);
    through(&mut e, &add(&voice(12.0, -40.0), &quiet));
    let pause = through(&mut e, &noise(20.0, -60.0));
    let (first, last) = (&pause[RATE..2 * RATE], &pause[18 * RATE..]);
    let rose = dbfs(last) - dbfs(first);
    assert!(rose.abs() < 1.0, "the pause rose by {rose:.1} dB");
    // Breathing 25 dB under the voice, for a few seconds.
    let breath = through(&mut e, &voice(4.0, -65.0));
    assert!(spoken(&breath) < -40.0, "{:.1}", spoken(&breath));
}

/// An amplifier's fan that starts with the over, and typing: as loud as a quiet voice, and no voice.
#[test]
fn a_fan_that_starts_and_a_keyboard_are_no_voice() {
    let mut fan = noise(5.0, -70.0);
    fan.extend(noise(10.0, -45.0));
    let mut keys = noise(15.0, -62.0);
    let click = noise(15.0, -36.0);
    for at in (0..15 * RATE - 80).step_by(RATE / 5) {
        keys[at..at + 80].copy_from_slice(&click[at..at + 80]);
    }
    for (name, mic) in [("fan", fan), ("keyboard", keys)] {
        let out = through(&mut pressed(), &mic);
        let end = 12 * RATE..14 * RATE;
        let rose = dbfs(&out[end.clone()]) - dbfs(&mic[end]);
        assert!(rose.abs() < 1.0, "{name}: raised by {rose:.1} dB");
    }
}

/// A microphone that starts with a moment of nothing, as many do, before the room is heard.
#[test]
fn a_microphone_that_wakes_up_is_no_pause_in_a_quiet_room() {
    let mut e = pressed();
    let mut mic = vec![1e-6; RATE / 8];
    mic.extend(noise(10.0, -50.0));
    let got = dbfs(&through(&mut e, &mic)[8 * RATE..]);
    assert!((got + 50.0).abs() < 3.0, "{got:.1}");
}

/// ⛔ No peak is cut off: a shout after quiet speech, and the microphone gain turned right up, stay
/// under the ceiling and keep their shape.
#[test]
fn no_clipped_sample_reaches_the_modem() {
    for (gain, on) in [(0.0, true), (20.0, true), (20.0, false)] {
        let mut e = pressed();
        e.settings.pc_mic_gain_db = gain;
        e.settings.radev2_mic_level = on;
        let mut mic = voice(8.0, -40.0);
        mic.extend(voice(4.0, -12.0));
        let out = through(&mut e, &mic);
        let peak = out.iter().fold(0f32, |m, x| m.max(x.abs()));
        assert!(peak <= CEILING, "gain {gain}, level {on}: {peak}");
        // CONTROL: it had something to hold back.
        assert!(peak > 0.8, "gain {gain}, level {on}: {peak}");
        let flat = out
            .windows(3)
            .filter(|w| w[0].abs() > 0.8 && w[0] == w[1] && w[1] == w[2]);
        assert_eq!(flat.count(), 0, "gain {gain}, level {on}: cut flat");
    }
}

/// The voice goes 4 ms later to the modem, and otherwise as it came where there is nothing to do.
#[test]
fn it_costs_four_milliseconds_and_off_changes_nothing_else() {
    let mut e = pressed();
    e.settings.radev2_mic_level = false;
    let mic = voice(1.6, -30.0);
    let out = through(&mut e, &mic);
    assert_eq!(DELAY * 1_000 / RATE, 3, "63 samples, 3.9 ms");
    assert_eq!(out.len(), mic.len());
    for (n, (out, mic)) in out[DELAY..].iter().zip(&mic).enumerate() {
        assert!((out - mic).abs() < 1e-4, "sample {n}: {out} for {mic}");
    }
}

/// ⛔ Only FreeDV's way has it. Plain voice through this computer's microphone is the microphone's
/// sample by sample, clipped at full scale as ever, whatever the switch says.
#[test]
fn plain_voice_is_not_touched() {
    let over = |on: bool| {
        let mut e = station(cat);
        mic_on(&mut e.settings);
        e.settings.radev2_mic_level = on;
        e.settings.pc_mic_gain_db = 6.0;
        e.set_ptt(true);
        let mut mic = voice(3.0, -20.0);
        mic[RATE] = 0.9;
        let (start, mut out) = (Instant::now(), vec![]);
        for (n, block) in mic.chunks(PC_MIC.samples(20) as usize).enumerate() {
            let now = start + Duration::from_millis(20 * n as u64);
            e.push_pc_mic(block, now);
            if let MicTick::Samples(s) = e.poll_pc_mic(now, 20.0, 1) {
                out.extend(s);
            }
        }
        (mic, out)
    };
    let ((mic, on), (_, off)) = (over(true), over(false));
    assert_eq!(on, off);
    let gain = 10f32.powf(6.0 / 20.0);
    let wanted: Vec<f32> = mic.iter().map(|x| (x * gain).clamp(-1.0, 1.0)).collect();
    let silent = on.iter().take_while(|x| **x == 0.0).count();
    let lead = wanted.iter().take_while(|x| **x == 0.0).count();
    let sent = &on[silent..];
    assert!(sent.len() > 2 * RATE, "premise: it was sent");
    assert_eq!(sent[..RATE], wanted[lead..][..RATE]);
    assert!(sent.contains(&1.0), "clipped as ever");
}

/// The meter shows the microphone as it comes, and only while it is open; the word stays for the
/// over after it.
#[test]
fn the_panel_shows_the_microphone_and_one_word() {
    let mut e = pressed();
    assert_eq!(shown(&e).mic_word, None);
    through(&mut e, &voice(4.0, -40.0));
    let now = shown(&e);
    assert_eq!(now.mic_word, Some(FreedvMicWord::Good));
    let peak = now.mic_db.expect("the microphone is open");
    assert!((-36.0..-24.0).contains(&peak), "raw, not raised: {peak}");
    e.set_ptt(false);
    let after = shown(&e);
    assert_eq!((after.mic_db, after.mic_word), (None, now.mic_word));

    // Nothing but the room, for two seconds.
    let mut e = pressed();
    through(&mut e, &noise(1.5, -60.0));
    assert_eq!(shown(&e).mic_word, None);
    through(&mut e, &noise(1.0, -60.0));
    assert_eq!(shown(&e).mic_word, Some(FreedvMicWord::Quiet));

    // Cut off at the microphone: 12 dB too much. A loud voice that is not cut off is good.
    let peak = |x: &[f32]| x.iter().fold(0f32, |m, x| m.max(x.abs()));
    let whole = voice(4.0, -30.0);
    let to_full = 0.97 / peak(&whole);
    for (times, word) in [
        (to_full, FreedvMicWord::Good),
        (4.0 * to_full, FreedvMicWord::Loud),
    ] {
        let mut e = pressed();
        let cut = whole.iter().map(|x| (x * times).clamp(-1.0, 1.0));
        through(&mut e, &cut.collect::<Vec<_>>());
        assert_eq!(shown(&e).mic_word, Some(word), "{times}");
    }
}

/// On from the start and from an older settings file, off stays off, and off is no gain: the voice
/// is sent as quiet as it is, and the word says so.
#[test]
fn the_switch_is_on_from_the_start_and_is_kept() {
    let e = pressed();
    assert!(e.settings.radev2_mic_level && shown(&e).mic_leveled);
    let older: crate::settings::Settings = serde_json::from_str("{}").unwrap();
    assert!(older.radev2_mic_level);

    let mut e = pressed();
    e.settings.radev2_mic_level = false;
    let file = serde_json::to_string(&e.settings).unwrap();
    let back: crate::settings::Settings = serde_json::from_str(&file).unwrap();
    assert!(!back.radev2_mic_level);
    let got = spoken(&through(&mut e, &voice(8.0, -40.0)));
    assert!((got + 40.0).abs() < 1.0, "{got:.1}");
    let shown = shown(&e);
    assert!(!shown.mic_leveled);
    assert_eq!(shown.mic_word, Some(FreedvMicWord::Quiet));
}

/// The log's line of an over: the voice as it came and as it went, and the shares.
#[test]
fn the_log_has_one_line_of_figures() {
    let mut e = pressed();
    through(&mut e, &voice(14.0, -40.0));
    let line = e.pc_mic.level.log_line(true);
    let figures = "RADEV2 microphone: voice -4";
    assert!(line.starts_with(figures), "{line}");
    for part in [
        "dBFS from the microphone",
        "to RADEV2",
        "gain +1",
        "limited ",
        "clipped 0.00 %",
    ] {
        assert!(line.contains(part), "{part}: {line}");
    }
    let mut e = pressed();
    through(&mut e, &noise(3.0, -60.0));
    assert!(e.pc_mic.level.log_line(true).contains("no voice heard"));
}

/// Broken samples are silence, and do not stay in the filters.
#[test]
fn a_broken_sample_does_no_harm() {
    let mut e = pressed();
    let mut mic = voice(10.0, -30.0);
    for (n, bad) in [f32::NAN, f32::INFINITY, f32::NEG_INFINITY]
        .into_iter()
        .enumerate()
    {
        mic[2 * RATE + n] = bad;
    }
    let got = spoken(&through(&mut e, &mic)[6 * RATE..]);
    assert!((got - AIM).abs() < 4.0, "{got:.1}");
}
