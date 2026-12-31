//! With the real program: a radio tuned about 100 Hz off is in sync and never hears a call.

use super::*;

/// The radio's audio when it is tuned `hz` lower: down to 0 Hz, the image there away, and up again.
fn tuned_off(over: &[f32], hz: f32) -> Vec<f32> {
    let turn = |n: usize, hz: f32| {
        let part = (f64::from(hz) * n as f64 / f64::from(CARD_RATE)).fract() as f32;
        (part * std::f32::consts::TAU).sin_cos()
    };
    let (mut i, mut q): (Vec<f32>, Vec<f32>) = over
        .iter()
        .enumerate()
        .map(|(n, x)| {
            let (sin, cos) = turn(n, 1_500.0);
            (2.0 * x * cos, -2.0 * x * sin)
        })
        .unzip();
    // The mean of 1/3000 s, where the image is, three times.
    for part in [&mut i, &mut q] {
        for _ in 0..3 {
            *part = part
                .windows(16)
                .map(|w| w.iter().sum::<f32>() / 16.0)
                .collect();
        }
    }
    let up = |(n, (i, q)): (usize, (&f32, &f32))| {
        let (sin, cos) = turn(n, 1_500.0 + hz);
        i * cos - q * sin
    };
    i.iter().zip(&q).enumerate().map(up).collect()
}

/// The receiver's own steps on this audio, in a time of the test's: after each 20 ms, whether it is in
/// sync and whether a call is overdue. At `move_at` seconds the dial moves by 100 Hz.
fn overdue(audio: &[f32], move_at: Option<usize>) -> Vec<(bool, bool)> {
    let mut e = engine();
    e.select_freedv(true);
    e.freedv_tick();
    let feed = Arc::new(ReceiveAudioFeed::default());
    let source = crate::receive_audio::ReceiveSource {
        epoch: 1,
        rate: CARD_RATE,
    };
    feed.replace_source(Some(source));
    let mut rx = Receiver::new(start(), e.freedv_link(), feed.clone(), Arc::default());
    let begin = Instant::now();
    while rx.proc.report().helper != Helper::Ready {
        assert!(begin.elapsed() < PATIENCE, "{:?}", rx.proc.report());
        std::thread::sleep(Duration::from_millis(5));
    }
    let mut shown = Vec::new();
    for (n, tick) in audio.chunks_exact(CARD_TICK).enumerate() {
        if move_at.is_some_and(|s| s * 50 == n) {
            e.set_frequency(14.2361, "20m", "USB");
            e.freedv_tick();
        }
        let now = begin + TICK * n as u32;
        feed.publish(source, now, tick);
        rx.step(now, ZERO);
        let asked = Instant::now();
        while rx.station.asked_since.is_some() {
            assert!(asked.elapsed() < PATIENCE, "no answer");
            std::thread::sleep(Duration::from_micros(200));
            rx.step(now, ZERO);
        }
        let s = rx.station.shown(&rx.proc.report());
        shown.push((s.in_sync, s.call_overdue));
    }
    shown
}

#[test]
fn a_call_is_overdue_only_when_the_radio_is_tuned_wrong() {
    let _alone = ALONE.lock().unwrap_or_else(|e| e.into_inner());
    PROGRAM.get_or_init(program);
    if !cfg!(all(target_arch = "x86_64", target_env = "gnu")) {
        return;
    }
    let over = station("W1AW", &speech(20));
    // Noise so many dB under the signal in 3 kHz, all of which is 9 dB more in the 24 kHz here.
    let heard = |hz: f32, snr: f32| {
        let mut audio = tuned_off(&over, hz);
        let noise = noise(dbfs(power(&audio)) + METER_DB - snr + 9.0, audio.len());
        audio.iter_mut().zip(noise).for_each(|(x, n)| *x += n);
        audio
    };
    let first = |shown: &[(bool, bool)]| shown.iter().position(|s| s.1).map(|n| n / 50);
    for snr in [20.0, 5.0, 0.0] {
        let shown = overdue(&heard(0.0, snr), None);
        let synced = shown.iter().filter(|s| s.0).count() / 50;
        assert!(synced >= 18, "{snr} dB: {synced} s in sync");
        assert_eq!(first(&shown), None, "right, {snr} dB");
    }
    // Weak, and gone for 3 s in the middle.
    let mut broken = heard(0.0, 0.0);
    let rate = CARD_RATE as usize;
    let gap = noise(dbfs(power(&over)) + METER_DB + 9.0, 3 * rate);
    broken[8 * rate..11 * rate].copy_from_slice(&gap);
    assert_eq!(first(&overdue(&broken, None)), None, "weak, with a break");
    for hz in [100.0, 125.0, 150.0, -125.0] {
        for snr in [20.0, 5.0] {
            let at = first(&overdue(&heard(hz, snr), None));
            assert!(matches!(at, Some(15..=16)), "{hz} Hz, {snr} dB: {at:?}");
        }
    }
    // The dial moves: it is gone at once, and the time starts anew.
    let shown = overdue(&heard(125.0, 20.0), Some(17));
    assert!(shown[16 * 50].1);
    assert!(
        shown[17 * 50..].iter().all(|s| !s.1),
        "after the dial moved"
    );
    all_gone();
}
