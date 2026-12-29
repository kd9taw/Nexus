//! ⛔ A LONG RUN OF FST4 OR FST4W DOES NOT END THE PROCESS. `four2a` keeps an FFT plan for every
//! array ADDRESS it is handed, forgets none, and at 2100 it runs `stop 'Too many FFTW plans
//! requested.'`: the whole process ends with exit code 0, no unkey is sent and no crash report is
//! written. The FST4 decoder allocates its FFT arrays anew for each decode, so where memory moves,
//! two plans are added per decode. `fst4_decode_frame` drops the plans before it decodes.

use modes::{make_mode, Decode, ModeKind};

const FST4_15: ModeKind = ModeKind::Fst4 {
    period_s: 15,
    wspr: false,
};
const FST4W_15: ModeKind = ModeKind::Fst4 {
    period_s: 15,
    wspr: true,
};

/// Set in the child process that makes the decodes (see [`many_decodes`]).
const CHILD: &str = "NEXUS_FST4_LONG_RUN_CHILD";

/// One period of `kind` with `msg` in it, over a little noise.
fn frame(kind: ModeKind, msg: &str) -> Vec<i16> {
    let mode = make_mode(kind);
    let wave = mode.gen_wave(&mode.encode(msg), 12_000.0, 1500.0);
    let mut seed = 1u32;
    (0..mode.frame_samples())
        .map(|i| {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            let noise = ((seed >> 16) % 400) as f32 - 200.0;
            (wave.get(i).copied().unwrap_or(0.0) * 1500.0 + noise) as i16
        })
        .collect()
}

/// FST4 searches 200 Hz, which is quick; the others need the wider span for their noise baseline.
fn decode(kind: ModeKind, iwave: &[i16]) -> Vec<Decode> {
    let half_width_hz = match kind {
        ModeKind::Fst4 { .. } => 100,
        _ => 500,
    };
    let mut decodes = make_mode(kind).decode_frame(
        iwave,
        1500 - half_width_hz,
        1500 + half_width_hz,
        1,
        "W9XYZ",
        "",
        0,
        1500,
        0,
        true,
        false,
        false,
    );
    // WSJT-X's FST4 decoder hands on `smax1` as the sync figure and never sets it
    // (`fst4_decode.f90:658`): it is whatever was on the stack. Nexus does not use it.
    if matches!(kind, ModeKind::Fst4 { .. }) {
        for d in &mut decodes {
            d.sync = 0.0;
        }
    }
    decodes
}

/// The child's part: more decodes than the plan table has room for, with the decoder's arrays at
/// new addresses each time. After every decode this thread takes blocks as large as the two arrays
/// the decoder has just freed, and keeps them, as an application may; the next decode's arrays
/// then have to go somewhere else. Nothing writes to the blocks, so they cost address space only.
/// The frames are silent, which decodes fastest; the last one has a signal in it.
#[test]
fn many_decodes() {
    if std::env::var_os(CHILD).is_none() {
        return;
    }
    let silence = vec![0i16; make_mode(FST4_15).frame_samples()];
    let mut kept: Vec<Vec<u8>> = Vec::new();
    for _ in 0..1100 {
        assert!(decode(FST4_15, &silence).is_empty());
        for bytes in [8 * (180_000 / 2 + 1), 8 * 10_000] {
            kept.push(Vec::with_capacity(bytes));
        }
    }
    let last = decode(FST4_15, &frame(FST4_15, "CQ K1ABC FN42"));
    println!("LAST {}", last[0].message);
}

/// In a process of its own, because the fault ends the process with exit code 0: run here, it
/// would end this test program too, and cargo would call that a pass.
#[test]
fn more_fst4_decodes_than_the_plan_table_holds_do_not_end_the_process() {
    let out = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "many_decodes", "--nocapture"])
        .env(CHILD, "1")
        .output()
        .unwrap();
    let said =
        String::from_utf8_lossy(&out.stdout).into_owned() + &String::from_utf8_lossy(&out.stderr);
    assert!(
        out.status.success() && said.contains("LAST CQ K1ABC FN42"),
        "{}: {said}",
        out.status
    );
}

/// Dropping the plans leaves every other decoder as it was. They share one table with FST4, and
/// two radios, or a second window, decode at the same time: each decoder here runs on a thread of
/// its own, and each decode is, to the bit, what the same frame gave with nothing else running.
#[test]
fn fst4_beside_other_decoders_changes_none_of_their_decodes() {
    let jobs: Vec<(ModeKind, Vec<i16>, Vec<Decode>)> = [
        (FST4_15, "CQ K1ABC FN42"),
        (FST4W_15, "K1ABC FN42 37"),
        (ModeKind::Ft8, "CQ K2ABC FN42"),
        (ModeKind::Ft4, "CQ K3ABC FN42"),
        (
            ModeKind::Q65 {
                period_s: 15,
                submode: 0,
            },
            "CQ K4ABC FN42",
        ),
    ]
    .into_iter()
    .map(|(kind, msg)| {
        let iwave = frame(kind, msg);
        let alone = decode(kind, &iwave);
        assert_eq!(alone.len(), 1, "{kind:?} decodes {msg:?}: {alone:?}");
        assert_eq!(alone[0].message, msg);
        (kind, iwave, alone)
    })
    .collect();
    std::thread::scope(|threads| {
        for (kind, iwave, alone) in &jobs {
            threads.spawn(move || {
                for _ in 0..4 {
                    let beside = decode(*kind, iwave);
                    assert_eq!(format!("{beside:?}"), format!("{alone:?}"), "{kind:?}");
                }
            });
        }
    });
}
