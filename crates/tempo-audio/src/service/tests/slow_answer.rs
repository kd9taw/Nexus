//! In which period does the answer to a JT65, Q65 or FST4 message go out?
//!
//! One contact, on the real `RadioLoop::step` with its own decode worker: W9XYZ (this station, even
//! periods) answers K1ABC's CQ with its grid; K1ABC's report comes in the next period, and again in
//! the one after our next over, as a partner repeats it who did not get his R-report. The question
//! is which over carries the R-report: the next one, as in FT8, or the one after.
//!
//! The clock is stepped 20 ms at a time, the audio arrives as it is played, and the clock stands
//! still while the worker decodes: the question is when a decode begins, and a decode here waits for
//! every other test's (one modem lock for the whole process). What went out is read twice: the
//! message the loop names on the air, and what this mode's own decoder finds in the audio the loop
//! played.

use super::*;
use tempo_core::modes::ModeKind;

const CQ: &str = "CQ K1ABC FN42";
const REPORT: &str = "W9XYZ K1ABC -24";
const TX1: &str = "K1ABC W9XYZ EN37";
const R_REPORT: &str = "K1ABC W9XYZ R";
const STEP_MS: f64 = 20.0;

/// One mode of the question.
#[derive(Clone, Copy)]
struct Case {
    name: &'static str,
    tier: Tier,
    kind: ModeKind,
    dial: (f64, &'static str),
}

const FT8: Case = Case {
    name: "FT8",
    tier: Tier::Ft8,
    kind: ModeKind::Ft8,
    dial: (14.074, "20m"),
};
const JT65B: Case = Case {
    name: "JT65B 144 MHz",
    tier: Tier::Jt65,
    kind: ModeKind::Jt65 { submode: 1 },
    dial: (144.120, "2m"),
};
const JT65A: Case = Case {
    name: "JT65A 14 MHz",
    tier: Tier::Jt65,
    kind: ModeKind::Jt65 { submode: 0 },
    dial: (14.076, "20m"),
};
const Q65_60A: Case = Case {
    name: "Q65-60A 50 MHz",
    tier: Tier::Q65,
    kind: ModeKind::Q65 {
        period_s: 60,
        submode: 0,
    },
    dial: (50.275, "6m"),
};
const Q65_30A: Case = Case {
    name: "Q65-30A 50 MHz",
    tier: Tier::Q65,
    kind: ModeKind::Q65 {
        period_s: 30,
        submode: 0,
    },
    dial: (50.275, "6m"),
};
const FST4_60: Case = Case {
    name: "FST4-60 1.8 MHz",
    tier: Tier::Fst4,
    kind: ModeKind::Fst4 {
        period_s: 60,
        wspr: false,
    },
    dial: (1.839, "160m"),
};

/// An over that went out: the period it keyed in (0 = our first), how far into it, the message the
/// loop named, and what the mode's decoder reads in the audio.
#[derive(Debug)]
struct Over {
    period: u64,
    into_ms: f64,
    named: Option<String>,
    heard: Vec<String>,
}

/// One period of `kind` as the sound card hands it over: Gaussian noise (twelve uniform draws) and
/// each `(message, audio Hz, dB in 2500 Hz)` in it.
fn period_of(kind: ModeKind, signals: &[(String, f32, f32)]) -> Vec<f32> {
    const NOISE: f32 = 0.03;
    let mode = tempo_core::modes::make_mode(kind);
    let mut seed = 0x5EED_u64;
    let mut uniform = || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        (seed >> 40) as f32 / (1u64 << 24) as f32
    };
    let mut out: Vec<f32> = (0..kind.capture_samples())
        .map(|_| ((0..12).map(|_| uniform()).sum::<f32>() - 6.0) * NOISE)
        .collect();
    for (msg, f0, snr) in signals {
        let wave = mode.gen_wave(&mode.encode(msg), 12_000.0, *f0);
        let a = NOISE * (2.0 * 2500.0 / 6000.0 * 10f32.powf(snr / 10.0)).sqrt();
        for (o, w) in out.iter_mut().zip(&wave) {
            *o += a * w;
        }
    }
    out
}

/// K1ABC's `msg` in a period of its own, 10 dB below the noise in 2500 Hz: every one of these
/// modes decodes it at once.
fn from_k1abc(kind: ModeKind, msg: &str) -> Vec<f32> {
    period_of(kind, &[(msg.to_string(), 1500.0, -10.0)])
}

/// What `kind`'s decoder reads in the audio of an over, at about the level of [`from_k1abc`] in
/// the noise a receiver adds: JT65's finds nothing in audio with none, and in a very strong JT65B
/// signal it finds a second, false message beside the right one.
fn read_back(kind: ModeKind, played: &[f32]) -> Vec<String> {
    let mut heard = period_of(kind, &[]);
    for (h, p) in heard.iter_mut().zip(played) {
        *h += 0.009 * p;
    }
    wsjt_messages_played(kind, &heard)
}

/// Run the contact for five periods. `at_ms` hands the sequencer K1ABC's first report that far into
/// its period, from the audio heard until then: a decode at that moment, which this mode has not.
fn contact(case: Case, at_ms: Option<f64>) -> Vec<Over> {
    let engine = Arc::new(Mutex::new(Engine::new("W9XYZ", "EN37", 0)));
    let period_ms = {
        let mut e = engine.lock().unwrap();
        let mut st = e.settings().clone();
        st.ft8_decoder = tempo_app::settings::DecoderStyle::Standard;
        match case.kind {
            ModeKind::Jt65 { submode } => st.jt65_submode = submode,
            ModeKind::Q65 { period_s, submode } => {
                st.q65_period_s = period_s;
                st.q65_submode = submode;
            }
            ModeKind::Fst4 { period_s, .. } => st.fst4_period_s = period_s,
            _ => {}
        }
        e.apply_settings(st);
        e.set_license_class("extra");
        e.set_tier(case.tier);
        e.set_frequency(case.dial.0, case.dial.1, "USB");
        e.set_tx_offset(1500.0);
        e.active_slot_secs() * 1000.0
    };
    assert_eq!(period_ms, case.kind.slot_secs() as f64 * 1000.0, "premise");
    let len = case.kind.capture_samples();
    // A day ahead of the real clock, on an even period.
    let pair = 2.0 * period_ms;
    let t0 = ((now_unix_ms() + 86_400_000.0) / pair).ceil() * pair;
    let slot0 = (t0 / period_ms) as u64;
    {
        let mut e = engine.lock().unwrap();
        assert_eq!(
            e.ingest(&from_k1abc(case.kind, CQ), slot0),
            1,
            "premise: K1ABC's CQ decoded"
        );
        e.call_station_ctx("K1ABC", Some("FN42"), Some(CQ), Some(-10), None)
            .expect("premise: K1ABC called");
        let _ = e.take_immediate_tx();
        assert_eq!(
            e.snapshot().qso.and_then(|q| q.tx_now).as_deref(),
            Some(TX1),
            "premise: our grid is next"
        );
    }
    let mut backend = MockBackend::new();
    let mut rig = Rig::vox();
    let mut state = loop_state();
    let mut station = StationSinks::new();
    let report = from_k1abc(case.kind, REPORT);
    println!("== {} (decode by hand at {at_ms:?} ms)", case.name);

    let next = |e: &Arc<Mutex<Engine>>| {
        let s = e.lock().unwrap().snapshot();
        (s.qso.and_then(|q| q.tx_now), s.tx_on_air)
    };
    let mut overs: Vec<(Over, usize)> = Vec::new();
    let (mut fed, mut keyed, mut decoded) = (0, false, None);
    let mut by_hand = at_ms;
    let mut last = next(&engine);
    for i in 0..(5.0 * period_ms / STEP_MS) as usize {
        let ms = i as f64 * STEP_MS;
        let (period, into) = ((ms / period_ms) as u64, ms % period_ms);
        if period % 2 == 1 {
            // The partner's period: his report, as it arrives.
            let n = ((into * 12.0) as usize).min(len);
            if into == 0.0 {
                fed = 0;
            }
            backend.queue_capture(report[fed..n].to_vec());
            fed = n;
        } else if fed != 0 {
            // The last step of his period.
            backend.queue_capture(report[fed..].to_vec());
            fed = 0;
        }
        if period == 1 && by_hand.is_some_and(|at| into >= at) {
            by_hand = None;
            let mut heard = report[..fed].to_vec();
            heard.resize(len, 0.0);
            let from = std::time::Instant::now();
            let n = engine.lock().unwrap().ingest(&heard, slot0 + 2);
            println!(
                "  period 1 +{:.2} s: decoded by hand, {n} decode(s) in {:.2} s",
                into / 1000.0,
                from.elapsed().as_secs_f64()
            );
        }
        let played = backend.played.len();
        let begun = std::time::Instant::now();
        loop {
            tick(
                &mut state,
                &engine,
                &mut backend,
                &mut rig,
                &mut station,
                t0 + ms,
            );
            if !state.decode_in_flight {
                break;
            }
            assert!(
                begun.elapsed().as_secs() < 300,
                "the decode never came back"
            );
            std::thread::sleep(std::time::Duration::from_millis(2));
        }
        let now = next(&engine);
        if rig.keyed && !keyed {
            overs.push((
                Over {
                    period,
                    into_ms: into,
                    named: now.1.clone(),
                    heard: Vec::new(),
                },
                played,
            ));
        }
        if rig.keyed != keyed {
            keyed = rig.keyed;
            println!(
                "  period {period} +{:.2} s: {}, on the air {:?}",
                into / 1000.0,
                if keyed { "KEYED" } else { "unkeyed" },
                now.1
            );
        }
        if now != last {
            println!(
                "  period {period} +{:.2} s: next to send {:?}, on the air {:?}",
                into / 1000.0,
                now.0,
                now.1
            );
            last = now;
        }
        if state.full_done_slot != decoded {
            decoded = state.full_done_slot;
            println!("  period {period} +{:.2} s: the full decode", into / 1000.0);
        }
    }
    let ends: Vec<usize> = overs
        .iter()
        .skip(1)
        .map(|o| o.1)
        .chain([backend.played.len()])
        .collect();
    let overs: Vec<Over> = overs
        .into_iter()
        .zip(ends)
        .map(|((mut o, from), to)| {
            o.heard = read_back(case.kind, &backend.played[from..to]);
            o
        })
        .collect();
    for o in &overs {
        println!("  OVER {o:?}");
    }
    println!("  dropped decodes: {}", state.dropped_decodes);
    overs
}

/// The over keyed in `period`, from its audio.
fn sent_in(overs: &[Over], period: u64) -> &str {
    let mut found = overs.iter().filter(|o| o.period == period);
    let over = found.next().unwrap_or_else(|| {
        panic!("no over in period {period}: {overs:?}");
    });
    assert!(found.next().is_none(), "one over a period: {overs:?}");
    assert!(over.into_ms < 100.0, "keyed at the boundary: {over:?}");
    assert_eq!(over.heard.len(), 1, "one message in the audio: {over:?}");
    assert_eq!(over.named.as_ref(), over.heard.first(), "named as sent");
    &over.heard[0]
}

/// The report heard in period 1 is answered in period 2.
fn answers_in_the_next_period(case: Case, at_ms: Option<f64>) {
    let overs = contact(case, at_ms);
    assert_eq!(sent_in(&overs, 0), TX1, "premise: our grid went out first");
    let next = sent_in(&overs, 2);
    assert!(
        next.starts_with(R_REPORT),
        "{}: the over after K1ABC's report was {next:?}, not the R-report; the one after that {:?}",
        case.name,
        sent_in(&overs, 4)
    );
}

#[test]
fn control_ft8_answers_in_the_next_period() {
    answers_in_the_next_period(FT8, None);
}

#[test]
fn jt65b_answers_in_the_next_period() {
    answers_in_the_next_period(JT65B, None);
}

#[test]
fn jt65a_on_14_mhz_answers_in_the_next_period() {
    answers_in_the_next_period(JT65A, None);
}

#[test]
fn q65_60a_answers_in_the_next_period() {
    answers_in_the_next_period(Q65_60A, None);
}

#[test]
fn q65_30a_answers_in_the_next_period() {
    answers_in_the_next_period(Q65_30A, None);
}

#[test]
fn fst4_60_answers_in_the_next_period() {
    answers_in_the_next_period(FST4_60, None);
}

/// CONTROLS: the same scenes with the report decoded at WSJT-X's moment (174 and 196 steps of
/// 0.288 s), from the audio heard until then. Everything but the moment is as above.
#[test]
fn control_jt65b_decoded_at_50_1_s_answers_in_the_next_period() {
    answers_in_the_next_period(JT65B, Some(174.0 * 288.0));
}

#[test]
fn control_jt65a_decoded_at_50_1_s_answers_in_the_next_period() {
    answers_in_the_next_period(JT65A, Some(174.0 * 288.0));
}

#[test]
fn control_q65_60a_decoded_at_56_4_s_answers_in_the_next_period() {
    answers_in_the_next_period(Q65_60A, Some(196.0 * 288.0));
}

/// How long one minute takes to decode, by the thread's own CPU time and by the wall. Run it alone,
/// pinned to one core.
#[test]
#[ignore = "a measurement, not a check"]
fn how_long_a_minute_takes_to_decode() {
    use tempo_core::modes::{DecodeRequest, NativeSource, SignalSource};
    let cpu_ns = || -> u64 {
        std::fs::read_to_string("/proc/thread-self/schedstat")
            .unwrap()
            .split_whitespace()
            .next()
            .unwrap()
            .parse()
            .unwrap()
    };
    let busy = |n: usize| -> Vec<(String, f32, f32)> {
        (0..n)
            .map(|i| {
                let c = |k: usize| char::from(b'A' + (k % 26) as u8);
                (
                    format!(
                        "CQ K{}{}{}{} FN42",
                        i % 10,
                        c(i),
                        c(i * 7 + 3),
                        c(i * 11 + 5)
                    ),
                    400.0 + 190.0 * i as f32,
                    -4.0 - (i * 5 % 17) as f32,
                )
            })
            .collect()
    };
    let one = |snr: f32| vec![(REPORT.to_string(), 1500.0, snr)];
    let scenes = [
        ("noise only", vec![]),
        ("one signal, -10 dB", one(-10.0)),
        ("one signal, -22 dB", one(-22.0)),
        ("one signal, -30 dB", one(-30.0)),
        ("twelve signals", busy(12)),
    ];
    for (name, kind) in [
        ("JT65A", JT65A.kind),
        ("JT65B", JT65B.kind),
        ("Q65-60A", Q65_60A.kind),
    ] {
        for (scene, signals) in &scenes {
            let iwave = tempo_core::channel::capture_to_i16(&period_of(kind, signals));
            for depth in [1, 3] {
                let mut source = NativeSource::from_kind(kind);
                let mut runs = Vec::new();
                let mut found = 0;
                for _ in 0..3 {
                    let req = DecodeRequest {
                        iwave: &iwave,
                        nfa: 200,
                        nfb: 4000,
                        ndepth: depth,
                        mycall: "",
                        hiscall: "",
                        nqso_progress: 0,
                        nfqso: 1500,
                        nftx: 1500,
                        frame_time_ms: 0,
                        ap: true,
                        ap_cq_only: false,
                        activity: true,
                        partial: false,
                        jtdx: None,
                    };
                    let (wall, cpu) = (std::time::Instant::now(), cpu_ns());
                    found = source.decode_a7(&req, false).len();
                    runs.push(format!(
                        "{:.2}/{:.2}",
                        wall.elapsed().as_secs_f64(),
                        (cpu_ns() - cpu) as f64 / 1e9
                    ));
                }
                println!(
                    "{name:8} {scene:20} depth {depth}: {found:2} decoded, wall/cpu s: {}",
                    runs.join("  ")
                );
            }
        }
    }
}
