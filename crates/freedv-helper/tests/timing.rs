//! What a computer has to do for FreeDV, and how late the speech is. Run it on the computer in
//! question, in a release build, with nothing else going on. It takes a minute:
//!
//! `cargo test --release -p freedv-helper --test timing -- --ignored --nocapture`
#![cfg(all(target_os = "linux", freedv_built))]

mod common;
use common::protocol::*;
use common::*;
use std::time::{Duration, Instant};

const FRAME: Duration = Duration::from_millis(40);

/// Time the program's working thread has spent on a processor.
fn worked(h: &Helper) -> Duration {
    let stat = std::fs::read_to_string(format!("/proc/{}/schedstat", h.child.id())).unwrap();
    Duration::from_nanos(stat.split(' ').next().unwrap().parse().unwrap())
}

/// Sends one frame every 40 ms, as a radio or a microphone does. `last` is the answer to wait for.
/// For each: processor time, and time until that answer.
fn paced(h: &mut Helper, kind: u8, last: u8, audio: &[i16], samples: usize) -> [Vec<f64>; 2] {
    let mut out = [vec![], vec![]];
    let start = Instant::now();
    for (n, some) in audio.chunks_exact(samples).enumerate() {
        std::thread::sleep((start + FRAME * n as u32).saturating_duration_since(Instant::now()));
        let before = worked(h);
        let sent = Instant::now();
        h.send(kind, &to_bytes(some));
        while h.read().unwrap().kind != last {}
        let answered = sent.elapsed();
        // It has gone back to waiting by then, so its count is up to date.
        std::thread::sleep(Duration::from_millis(3));
        out[0].push((worked(h) - before).as_secs_f64() * 1e3);
        out[1].push(answered.as_secs_f64() * 1e3);
    }
    out
}

fn report(what: &str, [cpu, answer]: [Vec<f64>; 2]) {
    let of = |mut v: Vec<f64>| {
        v.sort_by(f64::total_cmp);
        let mean = v.iter().sum::<f64>() / v.len() as f64;
        (mean, v[v.len() * 99 / 100], v[v.len() - 1])
    };
    let (n, (mean, p99, max), late) = (cpu.len(), of(cpu), of(answer));
    println!(
        "{what:<34} {n:>4} frames | processor ms: mean {mean:.2} p99 {p99:.2} max {max:.2} = {:.1} % of a core | answer ms: mean {:.2} p99 {:.2} max {:.2}",
        mean * 2.5, late.0, late.1, late.2
    );
}

#[test]
#[ignore = "a measurement, not a check"]
fn cost_and_delay_of_every_frame() {
    let pcm = speech(12);
    let (mut h, ready) = Helper::ready(true);
    println!("{ready:?}");
    h.send(TX_BEGIN, b"KH8/W1AW");
    let quiet = vec![0i16; 8_000 * 6];
    report(
        "transmit",
        paced(&mut h, TX_SPEECH, TX_MODEM, &pcm, SPEECH_SAMPLES),
    );
    h.send(TX_END, &[]);
    h.settle();
    let air = h.over("KH8/W1AW", &pcm);
    let mut number = random(5);
    let hiss: Vec<i16> = (0..8_000 * 6).map(|_| number() as i16 / 64).collect();
    for (what, audio) in [
        ("receive, silence", &quiet),
        ("receive, noise", &hiss),
        ("receive, a station, 48 kHz speech", &air),
        ("receive, silence after the over", &quiet),
    ] {
        report(
            what,
            paced(&mut h, RX_AUDIO, RX_STATUS, audio, MODEM_SAMPLES),
        );
    }
    let (mut narrow, _) = Helper::ready(false);
    let cost = paced(&mut narrow, RX_AUDIO, RX_STATUS, &air, MODEM_SAMPLES);
    report("receive, a station, 16 kHz speech", cost);

    let start = Instant::now();
    for _ in 0..20 {
        h.send(RX_RESET, &[]);
    }
    h.settle();
    println!(
        "starting afresh: {:.2} ms",
        start.elapsed().as_secs_f64() * 50.0
    );
    let start = Instant::now();
    let (h, _) = Helper::ready(true);
    println!(
        "from start to READY: {:.1} ms",
        start.elapsed().as_secs_f64() * 1e3
    );
    println!(
        "from stdin closed to ended: {:.1} ms",
        h.close().0.as_secs_f64() * 1e3
    );
}

/// Loudness of every millisecond, over the 10 around it, as an ear takes it.
fn curve(pcm: &[i16]) -> Vec<f64> {
    let energy: Vec<f64> = pcm
        .chunks_exact(16)
        .map(|c| c.iter().map(|s| f64::from(*s).powi(2)).sum())
        .collect();
    energy
        .windows(10)
        .map(|w| (w.iter().sum::<f64>() / 10.0 + 1e4).ln())
        .collect()
}

fn agreement(a: &[f64], b: &[f64]) -> f64 {
    let mean = |v: &[f64]| v.iter().sum::<f64>() / v.len() as f64;
    let (ma, mb) = (mean(a), mean(b));
    let sum = |f: &dyn Fn(f64, f64) -> f64| -> f64 {
        a.iter().zip(b).map(|(x, y)| f(x - ma, y - mb)).sum()
    };
    sum(&|x, y| x * y) / (sum(&|x, _| x * x) * sum(&|_, y| y * y)).sqrt()
}

/// From the microphone to the loudspeaker, with no time for the computing, the sound cards or the
/// way there: what the frames themselves cost, by how much radio audio is handed over at a time.
/// The made-up speech here reads some 40 ms longer than real speech did (146, 156 and 176 ms at 10,
/// 20 and 40 ms at a time).
#[test]
#[ignore = "a measurement, not a check"]
fn delay_of_the_frames_themselves() {
    let pcm = speech(12);
    let (mut h, _) = Helper::ready(false);
    let air = h.over("W1AW", &pcm);
    for at_a_time in [80, 160, 320, 640] {
        h.send(RX_RESET, &[]);
        // The speech of the first frame is complete, and goes on the air, at 40 ms.
        let (mut back, mut play_from, mut synced) = (Vec::new(), f64::MIN, None);
        for (n, some) in air.chunks(at_a_time).enumerate() {
            let now = 40.0 + ((n + 1) * at_a_time) as f64 / 8.0;
            h.send(RX_AUDIO, &to_bytes(some));
            let (said, _) = h.settle();
            let speech = spoken(&said);
            if !speech.is_empty() {
                // Played without a gap, no sample may be due before it has come.
                play_from = play_from.max(now - back.len() as f64 / 16.0);
                back.extend(speech);
            }
            if synced.is_none() && statuses(&said)[0].in_sync {
                synced = Some(now - 40.0);
            }
        }
        let (sent, heard) = (curve(&pcm), curve(&back));
        let of = |missed: usize| agreement(&sent[missed + 1_000..][..9_000], &heard[1_000..10_000]);
        let missed = (0..450).max_by(|a, b| of(*a).total_cmp(&of(*b))).unwrap();
        println!(
            "{:>2} ms at a time: in sync after {:.0} ms, the first {missed} ms of speech missed, then {:.0} ms from microphone to loudspeaker (agreement {:.2})",
            at_a_time / 8,
            synced.unwrap(),
            play_from - missed as f64,
            of(missed)
        );
    }
}
