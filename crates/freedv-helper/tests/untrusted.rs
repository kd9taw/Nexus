//! What the program does with frames that are wrong, too many, or never read, and how it ends.
#![cfg(freedv_built)]

mod common;
use common::protocol::*;
use common::*;
use std::io::{Read, Write};
use std::process::Stdio;
use std::time::{Duration, Instant};

/// Something the protocol does not allow: it says so once, last, and ends with code 2, with its
/// stdin still open.
fn is_fatal(h: Helper, words: &str) {
    let (said, status) = h.until_it_ends();
    let last = said.last().unwrap_or_else(|| panic!("no FATAL: {words}"));
    assert_eq!(last.kind, FATAL);
    let text = String::from_utf8(last.payload.clone()).unwrap();
    assert!(text.contains(words), "{text:?} does not say {words:?}");
    assert_eq!(said.iter().filter(|f| f.kind == FATAL).count(), 1);
    assert_eq!(status.code(), Some(2), "{words}");
}

#[test]
fn a_frame_the_protocol_does_not_allow_ends_it() {
    let bad = |bytes: &[u8]| {
        let (mut h, _) = Helper::ready(false);
        h.raw(bytes);
        is_fatal(h, "bad frame");
    };
    bad(&[0; HEADER]); // no such type
    bad(&frame(READY, 1, &[0; 9])); // a type of the other direction
    bad(&[PING, 1, 0, 0, 0, 0, 0, 0]); // byte 1
    bad(&frame(PING, 1, &[0]));
    bad(&frame(RX_AUDIO, 1, &[]));
    bad(&frame(RX_AUDIO, 1, &[0; 3]));
    bad(&frame(TX_SPEECH, 1, &[0; 1278]));
    bad(&frame(TX_SPEECH, 1, &[0; 1282]));
    // Longer than any frame: refused on the header, with none of the payload sent.
    bad(&[RX_AUDIO, 0, 0x02, 0x10, 0, 0, 0, 0]);
    bad(&[TX_BEGIN, 0, 0xff, 0xff, 0, 0, 0, 0]);
}

#[test]
fn it_wants_one_greeting_first_and_in_its_own_version() {
    let mut early = Helper::silent();
    early.send(PING, &[]);
    is_fatal(early, "HELLO");
    let (mut twice, _) = Helper::ready(false);
    twice.send(HELLO, &hello(false));
    is_fatal(twice, "HELLO");
    let mut other = Helper::silent();
    let [a, b] = (VERSION + 1).to_le_bytes();
    other.send(HELLO, &[a, b, 0]);
    is_fatal(other, "version");
    let mut widening = Helper::silent();
    let [a, b] = VERSION.to_le_bytes();
    widening.send(HELLO, &[a, b, 2]);
    is_fatal(widening, "widening");
    // Our own version with something missing or added is no HELLO of ours.
    for wrong in [&[a, b][..], &[a, b, 0, 0]] {
        let mut h = Helper::silent();
        h.send(HELLO, wrong);
        is_fatal(h, "widening");
    }
}

/// A later version may say more in its HELLO, or less. It is told which version this is.
#[test]
fn a_greeting_of_another_version_is_told_so_whatever_its_length() {
    let [a, b] = (VERSION + 1).to_le_bytes();
    for length in [2, 4, 40, MAX_PAYLOAD] {
        let mut hello = vec![9; length];
        hello[..2].copy_from_slice(&[a, b]);
        let mut h = Helper::silent();
        h.send(HELLO, &hello);
        let words = format!("version {} asked for, this is {VERSION}", VERSION + 1);
        is_fatal(h, &words);
    }
}

/// Byte for byte as the tables in the header of `protocol.rs` have it.
#[test]
fn the_answers_are_laid_out_as_the_header_says() {
    let ready = Ready {
        protocol: 0x0201,
        library: (3, 4),
        callsign: true,
        speech_rate: 48_000,
        program: "1.2".into(),
    };
    let bytes = [&[1, 2, 3, 4, 1, 0x80, 0xbb, 0, 0][..], b"1.2"].concat();
    assert_eq!(ready.encode(), bytes);
    assert_eq!(Ready::decode(&bytes), Some(ready));

    let status = Status {
        in_sync: false,
        over_ended: false,
        call_uncertain: false,
        mistuned: -1,
        snr_db: 1.0,
        offset_hz: -2.0,
    };
    let bytes = |flags| vec![flags, 0xff, 0, 0, 0x80, 0x3f, 0, 0, 0, 0xc0];
    let all = [
        (
            1,
            Status {
                in_sync: true,
                ..status
            },
        ),
        (
            2,
            Status {
                over_ended: true,
                ..status
            },
        ),
        (
            4,
            Status {
                call_uncertain: true,
                ..status
            },
        ),
    ];
    for (flags, status) in all {
        assert_eq!(status.encode(), bytes(flags));
        assert_eq!(Status::decode(&bytes(flags)), Some(status));
    }
}

/// What it says it is, in the greeting and on the command line, where it also starts nothing.
#[test]
fn it_says_its_version_and_what_it_can_do() {
    let (_h, ready) = Helper::ready(true);
    let callsign = std::path::Path::new("../../vendor/freedv-backend").exists();
    let want = Ready {
        protocol: VERSION,
        library: (2, 5),
        callsign,
        speech_rate: 48_000,
        program: env!("CARGO_PKG_VERSION").into(),
    };
    assert_eq!(ready, want);

    let out = command().arg("--version").output().unwrap();
    assert_eq!(out.status.code(), Some(0));
    let has = if callsign { "callsign" } else { "no callsign" };
    let version = env!("CARGO_PKG_VERSION");
    assert_eq!(
        String::from_utf8(out.stdout).unwrap().trim_end(),
        format!("nexus-freedv {version}, protocol {VERSION}, RADE V2 (rade_c 2.5), {has}")
    );
    let out = command().arg("--listen").output().unwrap();
    assert_eq!((out.status.code(), out.stdout.len()), (Some(2), 0));
}

/// What was sent before the bad frame is answered before the end.
#[test]
fn good_frames_before_a_bad_one_are_answered() {
    let (mut h, _) = Helper::ready(false);
    h.raw(&[frame(PING, 7, &[]), vec![0xff; HEADER]].concat());
    let (said, _) = h.until_it_ends();
    let kinds: Vec<_> = said.iter().map(|f| (f.kind, f.sequence)).collect();
    assert_eq!(kinds, [(PONG, 7), (FATAL, 0)]);
}

/// The most a frame may be answered with, in bytes.
fn most(kind: u8, length: usize, waiting: &mut usize) -> usize {
    match kind {
        HELLO => 100,
        RX_AUDIO => {
            // 40 ms of 48 kHz speech for 320 samples, and what an earlier frame left over. The
            // receiver may take 160 samples less or more than the clock says.
            *waiting += length / 2 + 160;
            let speech = *waiting / MODEM_SAMPLES;
            *waiting %= MODEM_SAMPLES;
            speech * (HEADER + SPEECH_SAMPLES * 6) + HEADER + MAX_CALL + HEADER + 10
        }
        TX_SPEECH => HEADER + MODEM_SAMPLES * 2,
        TX_END => HEADER + EOO_SAMPLES * 2,
        TX_BEGIN => HEADER + 1,
        PING => HEADER + 8,
        _ => 0,
    }
}

/// Ten thousand random frames, in 200 runs of the program that each end with a broken or cut one:
/// it never crashes, and never says more than the answers it owes.
#[test]
fn ten_thousand_random_frames_do_no_harm() {
    let mut number = random(1);
    let mut sent = 0;
    for run in 0..200 {
        let (mut h, _) = Helper::ready(run % 2 == 0);
        let (mut allowed, mut said, mut waiting) = (0, 0, 0);
        let count = |all: &[Frame]| -> usize { all.iter().map(|f| HEADER + f.payload.len()).sum() };
        for n in 0..50 {
            let mut pick = |from: &[u8]| from[number() as usize % from.len()];
            let kind = pick(&[
                RX_AUDIO, RX_AUDIO, TX_SPEECH, TX_SPEECH, TX_BEGIN, TX_END, RX_RESET, PING,
            ]);
            let length = match kind {
                RX_AUDIO => 2 + number() as usize % 2_048 * 2,
                TX_SPEECH => SPEECH_SAMPLES * 2,
                TX_BEGIN => number() as usize % 40,
                _ => 0,
            };
            let mut payload: Vec<u8> = (0..length).map(|_| number() as u8).collect();
            if kind == TX_BEGIN && number().is_multiple_of(2) {
                payload = b"W1AW".to_vec();
            }
            allowed += most(kind, length, &mut waiting);
            h.send(kind, &payload);
            sent += 1;
            if n % 10 == 9 {
                said += count(&h.settle().0);
                allowed += most(PING, 0, &mut waiting);
            }
        }
        // The end: a random header, or a good frame cut short and the pipe closed.
        if run % 4 == 3 {
            let whole = frame(TX_SPEECH, 0, &[1; SPEECH_SAMPLES * 2]);
            h.raw(&whole[..number() as usize % whole.len()]);
            assert_eq!(h.close().1.code(), Some(0));
        } else {
            let mut head: [u8; HEADER] = std::array::from_fn(|_| number() as u8);
            head[1] |= 1;
            h.raw(&head);
            let (rest, status) = h.until_it_ends();
            assert_eq!(rest.last().unwrap().kind, FATAL);
            assert_eq!((rest.len(), status.code()), (1, Some(2)));
        }
        sent += 1;
        assert!(said <= allowed, "{said} bytes said, {allowed} owed");
    }
    assert!(sent > 10_000);
}

/// The shortest of a few tries: a busy machine can only make one longer.
fn quickest(mut end: impl FnMut() -> Helper) -> Duration {
    let mut best = Duration::MAX;
    for _ in 0..8 {
        let (took, status) = end().close();
        assert_eq!(status.code(), Some(0));
        best = best.min(took);
    }
    best
}

const AT_ONCE: Duration = Duration::from_millis(100);

#[test]
fn closing_stdin_ends_it_at_once() {
    let idle = quickest(|| Helper::ready(false).0);
    assert!(idle < AT_ONCE, "idle: {idle:?}");
    let never_greeted = quickest(Helper::silent);
    assert!(never_greeted < AT_ONCE, "not greeted: {never_greeted:?}");
    let half_a_frame = quickest(|| {
        let (mut h, _) = Helper::ready(false);
        h.raw(&frame(TX_SPEECH, 1, &[0; 1280])[..700]);
        h
    });
    assert!(half_a_frame < AT_ONCE, "half a frame: {half_a_frame:?}");
    let in_an_over = quickest(|| {
        let (mut h, _) = Helper::ready(false);
        h.send(TX_BEGIN, b"W1AW");
        h.send(TX_SPEECH, &[0; 1280]);
        h
    });
    assert!(in_an_over < AT_ONCE, "in an over: {in_an_over:?}");
}

/// Nobody reads its stdout, so it is stuck in a write with work waiting. It still ends.
#[test]
fn closing_stdin_ends_it_at_once_when_nobody_reads() {
    let mut best = Duration::MAX;
    for _ in 0..4 {
        let mut child = command().spawn().unwrap();
        let mut stdin = child.stdin.take().unwrap();
        stdin.write_all(&frame(HELLO, 0, &hello(true))).unwrap();
        // Many short answers fill the pipe. What comes too fast is thrown away.
        for n in 0..40_000 {
            stdin.write_all(&frame(RX_AUDIO, n, &[0; 2])).unwrap();
            if n % 100 == 0 {
                std::thread::sleep(Duration::from_millis(1));
            }
        }
        let start = Instant::now();
        drop(stdin);
        assert_eq!(end_of(&mut child).code(), Some(0));
        best = best.min(start.elapsed());
        // And it was stuck: the pipe is full.
        let mut unread = Vec::new();
        let mut stdout = child.stdout.take().unwrap();
        stdout.read_to_end(&mut unread).unwrap();
        let full = if cfg!(target_os = "linux") {
            60_000
        } else {
            4_000
        };
        assert!(unread.len() >= full, "only {} bytes", unread.len());
    }
    assert!(best < AT_ONCE, "{best:?}");
}

/// The other end of its stdout is gone: it ends by itself at the next answer, and does not run on
/// unheard.
#[test]
fn it_ends_when_its_stdout_is_gone() {
    let mut child = command().spawn().unwrap();
    drop(child.stdout.take());
    let mut stdin = child.stdin.take().unwrap();
    stdin.write_all(&frame(HELLO, 0, &hello(false))).unwrap();
    // More than one answer: another test starting a program holds a copy of the pipe for a moment,
    // and an answer written just then is not an error.
    let start = Instant::now();
    while child.try_wait().unwrap().is_none() && start.elapsed() < PATIENCE {
        let _ = stdin.write_all(&frame(PING, 0, &[]));
        std::thread::sleep(Duration::from_millis(5));
    }
    assert_eq!(end_of(&mut child).code(), Some(1));
}

/// Falling behind: five seconds of radio audio arrive while nothing it says is read. What was
/// thrown away is counted, every frame is answered or counted, and it goes on working.
#[test]
fn late_audio_is_thrown_away_and_counted() {
    let mut child = command().spawn().unwrap();
    let mut stdin = child.stdin.take().unwrap();
    stdin.write_all(&frame(HELLO, 0, &hello(true))).unwrap();
    let air = {
        let (mut h, _) = Helper::ready(false);
        h.over("W1AW", &speech(5))
    };
    let mut sent = 0;
    for forty_ms in air.chunks_exact(MODEM_SAMPLES) {
        sent += 1;
        stdin
            .write_all(&frame(RX_AUDIO, sent, &to_bytes(forty_ms)))
            .unwrap();
        // Slower than it can take them in, so it is the unread stdout that holds it up.
        std::thread::sleep(Duration::from_millis(5));
    }
    stdin.write_all(&frame(PING, 9_999, &[])).unwrap();
    let mut said = Vec::new();
    for f in frames(child.stdout.take().unwrap()) {
        let done = f.kind == PONG;
        said.push(f);
        if done {
            break;
        }
    }
    let answered: Vec<u32> = said
        .iter()
        .filter(|f| f.kind == RX_STATUS)
        .map(|f| f.sequence)
        .collect();
    let pong = &said.last().unwrap().payload;
    let lost = u32::from_le_bytes(pong[..4].try_into().unwrap());
    assert_eq!(answered.len() as u32 + lost, sent, "{lost} thrown away");
    assert!(lost > 25, "only {lost} thrown away");
    assert_eq!(answered.last(), Some(&sent), "the newest was not kept");
    assert_eq!(pong[4..], [0; 4], "no speech was sent");
    drop(stdin);
    end_of(&mut child);
}

/// Too many frames at once: the audio of both directions goes, also speech that is not late.
#[test]
fn too_many_frames_cost_the_audio_of_both_directions() {
    let (mut h, _) = Helper::ready(false);
    h.send(TX_BEGIN, b"W1AW");
    let speech = frame(TX_SPEECH, 1, &[0; SPEECH_SAMPLES * 2]);
    let tiny = frame(RX_AUDIO, 2, &[0; 2]);
    // In one write, so that they come faster than speech can be worked on.
    h.raw(&[speech.repeat(20), tiny.repeat(400)].concat());
    let (said, lost) = h.settle();
    let answered = said.iter().filter(|f| f.kind == TX_MODEM).count() as u32;
    assert_eq!(answered + lost[1], 20);
    assert!(lost[1] > 0 && lost[0] > 0, "{lost:?}");
}

/// Two hundred megabytes of audio with nobody reading take it nowhere, and a flood of frames that
/// cannot be thrown away ends it.
#[cfg(target_os = "linux")]
#[test]
fn a_flood_does_not_fill_the_memory() {
    let mut child = command().spawn().unwrap();
    let mut stdin = child.stdin.take().unwrap();
    stdin.write_all(&frame(HELLO, 0, &hello(true))).unwrap();
    let peak = |child: &std::process::Child| -> u64 {
        let status = std::fs::read_to_string(format!("/proc/{}/status", child.id())).unwrap();
        let line = status.lines().find(|l| l.starts_with("VmHWM:")).unwrap();
        line.split_whitespace().nth(1).unwrap().parse().unwrap()
    };
    let audio = frame(RX_AUDIO, 1, &[0x55; 4096]);
    for _ in 0..500 {
        stdin.write_all(&audio).unwrap();
    }
    let before = peak(&child);
    for _ in 0..50_000 {
        stdin.write_all(&audio).unwrap();
    }
    let grown = peak(&child) - before;
    assert!(grown < 4_096, "grew by {grown} kB");

    for n in 0..1_000 {
        stdin.write_all(&frame(PING, n, &[])).unwrap_or(());
    }
    let last = frames(child.stdout.take().unwrap()).last().unwrap();
    assert_eq!(last.kind, FATAL);
    let text = String::from_utf8(last.payload).unwrap();
    assert!(text.contains("waiting"), "{text}");
    assert_eq!(end_of(&mut child).code(), Some(2));
}

/// Nobody reads its stderr. It says nothing there, however many overs and changes of frequency, so
/// it never gets stuck on it. And its stdout is read, so every frame is answered.
#[test]
fn it_is_silent_on_stderr_and_needs_nobody_there() {
    let mut quiet = command();
    quiet.stderr(Stdio::piped());
    let mut h = Helper::from(quiet);
    h.greet(true);
    let stderr = h.child.stderr.take().unwrap();
    let air = h.over("W1AW", &speech(4));
    h.hear(&air);
    // rade_c has 107 bytes to say each time it opens a modem, and a pipe holds 64 kB.
    for n in 0..1_000 {
        if n % 2 == 0 {
            h.send(RX_RESET, &[]);
        } else {
            h.over("W1AW", &[]);
        }
        h.settle();
    }
    let (took, status) = h.close();
    assert_eq!(status.code(), Some(0));
    assert!(took < AT_ONCE, "{took:?}");
    assert_eq!(std::io::read_to_string(stderr).unwrap(), "");
}

/// Neither its stderr nor its stdout has any room, and the first over is running.
#[test]
fn closing_stdin_ends_it_at_once_when_both_pipes_are_full() {
    let mut best = Duration::MAX;
    for _ in 0..4 {
        let (_unread, stderr) = full_pipe();
        let mut child = command().stderr(stderr).spawn().unwrap();
        let mut stdin = child.stdin.take().unwrap();
        stdin.write_all(&frame(HELLO, 0, &hello(true))).unwrap();
        stdin.write_all(&frame(TX_BEGIN, 1, b"W1AW")).unwrap();
        for n in 0..200 {
            let speech = frame(TX_SPEECH, n, &[0; SPEECH_SAMPLES * 2]);
            stdin.write_all(&speech).unwrap();
            // Slow enough that few are thrown away: the answers must fill the pipe.
            std::thread::sleep(Duration::from_millis(5));
        }
        let start = Instant::now();
        drop(stdin);
        assert_eq!(end_of(&mut child).code(), Some(0));
        best = best.min(start.elapsed());
        let mut unread = Vec::new();
        let mut stdout = child.stdout.take().unwrap();
        stdout.read_to_end(&mut unread).unwrap();
        let full = if cfg!(target_os = "linux") {
            60_000
        } else {
            4_000
        };
        assert!(unread.len() >= full, "only {} bytes", unread.len());
    }
    assert!(best < AT_ONCE, "{best:?}");
}
