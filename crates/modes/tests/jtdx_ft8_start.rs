//! How much of an FT8 period the JTDX-style decoder reads: the audio that is in when its full pass
//! starts, 48 half-symbols (13.824 s), and under SWL 49 (14.112 s). A loud burst put after that
//! changes nothing; one put just before it does.

use modes::jtdx::{self, JtdxKnobs};
use modes::{DecodeRequest, DecodeSink, JtdxRequest, ModeKind, NativeSource, SignalSource};

const NMAX: usize = 180_000;
const STEP: usize = 3456;

/// Four stations 0.9 s late, whose tones run on to 14.04 s, in light noise.
fn period() -> Vec<f32> {
    let mut seed = 0x5EED_u64;
    let mut noise = move || {
        seed = seed
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (seed >> 40) as f32 / (1u64 << 24) as f32 - 0.5
    };
    let mut x: Vec<f32> = (0..NMAX).map(|_| noise() * 400.0).collect();
    let at = (1.4 * ft8::SAMPLE_RATE) as usize;
    for (i, msg) in [
        "CQ K1ABC FN42",
        "CQ W9XYZ EN37",
        "CQ N0AAA EM48",
        "CQ K8ZZZ EN82",
    ]
    .iter()
    .enumerate()
    {
        let f0 = 600.0 + 500.0 * i as f32;
        let wave = ft8::gen_wave(&ft8::encode(msg), ft8::SAMPLE_RATE, f0);
        for (s, v) in x[at..].iter_mut().zip(&wave) {
            *s += 300.0 * v;
        }
    }
    x
}

/// `x` with a loud burst from half-symbol `from` to the end.
fn burst_from(x: &[f32], from: usize) -> Vec<i16> {
    x.iter()
        .enumerate()
        .map(|(i, v)| {
            let loud = if i < from * STEP {
                0.0
            } else if (i / 3) % 2 == 0 {
                9_000.0
            } else {
                -9_000.0
            };
            (v + loud) as i16
        })
        .collect()
}

#[derive(Default)]
struct Sink;
impl DecodeSink for Sink {
    fn found(&mut self, _: &modes::Decode) {}
}

fn decodes(iwave: &[i16], swl: bool) -> Vec<(String, i32, i32, i32)> {
    jtdx::reset();
    let jtdx = JtdxRequest {
        knobs: JtdxKnobs {
            cycles: 3,
            sensitivity: 3,
            rx_freq_sensitivity: 3,
            threads: 1,
            wide_dx_search: false,
            cand_thin: 100,
            swl,
        },
        napwid: 5,
        mycall: "KD9TAW".into(),
        hiscall: String::new(),
        hisgrid: String::new(),
        mybcall: "KD9TAW".into(),
        hisbcall: String::new(),
        mycall_std: true,
        hiscall_std: false,
        hound: false,
        dx_search: false,
        ft4_depth: 3,
    };
    let req = DecodeRequest {
        iwave,
        nfa: 200,
        nfb: 2900,
        ndepth: 3,
        mycall: "",
        hiscall: "",
        nqso_progress: 0,
        nfqso: 1500,
        nftx: 1500,
        frame_time_ms: 15_000,
        ap: true,
        ap_cq_only: false,
        activity: false,
        partial: false,
        jtdx: Some(&jtdx),
        eme: None,
    };
    let mut out: Vec<_> = NativeSource::from_kind(ModeKind::Ft8)
        .decode_streaming(&req, true, &mut Sink)
        .into_iter()
        .map(|d| {
            let dt = (d.dt * 100.0).round() as i32;
            (
                d.message.trim().to_string(),
                d.snr,
                dt,
                d.freq.round() as i32,
            )
        })
        .collect();
    out.sort();
    out
}

#[test]
fn the_full_pass_reads_the_audio_that_is_in_when_it_starts() {
    let x = period();
    for (swl, steps) in [(false, 48), (true, 49)] {
        // Decoded once beforehand: the decoder remembers a period's calls, and each run below
        // must start from the same memory.
        let clean = burst_from(&x, NMAX);
        decodes(&clean, swl);
        let plain = decodes(&clean, swl);
        assert_eq!(plain.len(), 4, "premise, swl {swl}: {plain:?}");
        assert_eq!(
            decodes(&burst_from(&x, steps), swl),
            plain,
            "swl {swl}: nothing after {steps} half-symbols is read"
        );
        assert_ne!(
            decodes(&burst_from(&x, steps - 1), swl),
            plain,
            "control, swl {swl}: the half-symbol before is"
        );
    }
}
