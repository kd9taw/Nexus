//! Speech in, modem audio out, and back: what the program is for.
#![cfg(freedv_built)]

mod common;
use common::protocol::*;
use common::*;

fn loudness(samples: &[i16], per_10_ms: usize) -> Vec<f32> {
    samples
        .chunks_exact(per_10_ms)
        .map(|f| (f.iter().map(|s| f32::from(*s).powi(2)).sum::<f32>() / f.len() as f32).sqrt())
        .collect()
}

/// The best agreement of the two loudness curves over delays up to 800 ms.
fn agreement(sent: &[f32], heard: &[f32]) -> f32 {
    let one = |a: &[f32], b: &[f32]| {
        let n = a.len().min(b.len());
        let mean = |v: &[f32]| v[..n].iter().sum::<f32>() / n as f32;
        let (ma, mb) = (mean(a), mean(b));
        let (mut ab, mut aa, mut bb) = (0.0, 0.0, 0.0);
        for (x, y) in a.iter().zip(b) {
            ab += (x - ma) * (y - mb);
            aa += (x - ma).powi(2);
            bb += (y - mb).powi(2);
        }
        ab / (aa * bb).sqrt()
    };
    (0..80)
        .map(|lag| one(&sent[lag..], heard))
        .fold(f32::MIN, f32::max)
}

/// Longer than the program waits before it says that an over has ended.
const SILENCE: [i16; 8_000] = [0; 8_000];

/// At both speech rates: nearly every frame comes back, loud and quiet where they were, the
/// status says what happened, and the callsign is heard and nothing else is.
#[test]
fn an_over_comes_back_as_speech_with_its_callsign_and_its_end() {
    let pcm = speech(12);
    for (widening, rate) in [(false, 16_000), (true, 48_000)] {
        let (mut h, ready) = Helper::ready(widening);
        assert_eq!(ready.speech_rate, rate);
        let air = h.over("KH8/W1AW", &pcm);
        assert_eq!(air.len(), 300 * MODEM_SAMPLES + EOO_SAMPLES);
        let said = h.hear(&[&air[..], &SILENCE].concat());

        let back = spoken(&said);
        let seconds = back.len() as f32 / rate as f32;
        assert!((11.4..=12.0).contains(&seconds), "{seconds} s of 12");
        let of_12 = loudness(&pcm, 160);
        let best = agreement(&of_12, &loudness(&back, rate as usize / 100));
        assert!(best > 0.8, "loudness agreement {best}");

        let status = statuses(&said);
        assert_eq!(status.iter().filter(|s| s.over_ended).count(), 1);
        let good = status.iter().filter(|s| s.in_sync).collect::<Vec<_>>();
        assert!(good.len() > 285, "in sync for {} of 300", good.len());
        assert!(good.iter().all(|s| s.offset_hz.abs() < 5.0));
        assert!(good[100..].iter().all(|s| s.snr_db > 10.0));
        let last = status.last().unwrap();
        assert_eq!(*last, Status::default(), "silence after the over");

        let calls = heard(&said);
        assert_eq!(calls.is_empty(), !ready.callsign, "{calls:?}");
        assert!(calls.iter().all(|c| c == "KH8/W1AW"), "{calls:?}");
        assert_eq!(h.settle(), (vec![], [0, 0]), "nothing was thrown away");
    }
}

/// The library takes some loud speech for the end-of-over signal, drops the station and finds it
/// again. That is not an end: it is said once, after the real one.
#[test]
fn an_over_ends_once_however_often_the_library_thinks_so() {
    let (mut h, _) = Helper::ready(false);
    let air = h.over("W1AW", &shouting());
    let status = statuses(&h.hear(&[&air[..], &SILENCE].concat()));
    let sync: Vec<bool> = status.iter().map(|s| s.in_sync).collect();
    let lost = sync.windows(2).filter(|w| w[0] && !w[1]).count();
    assert_eq!(lost, 2, "this speech no longer shows it");
    let ends: Vec<usize> = (0..status.len())
        .filter(|i| status[*i].over_ended)
        .collect();
    assert_eq!(ends.len(), 1, "{ends:?}");
    let ms_after = (ends[0] * 40) as i64 - (air.len() / 8) as i64;
    assert!((600..=900).contains(&ms_after), "{ms_after} ms");

    // An end that is still waiting to be said goes with the station.
    h.send(RX_RESET, &[]);
    h.hear(&air);
    h.send(RX_RESET, &[]);
    assert!(statuses(&h.hear(&SILENCE)).iter().all(|s| !s.over_ended));
}

/// The answers in which a call is heard, and whether each says that it is uncertain.
fn calls(said: &[Frame]) -> Vec<(u32, String, bool)> {
    let uncertain = |n: u32| {
        let of = said.iter().find(|f| (f.kind, f.sequence) == (RX_STATUS, n));
        Status::decode(&of.unwrap().payload).unwrap().call_uncertain
    };
    let of = said.iter().filter(|f| f.kind == RX_HEARD);
    of.map(|f| {
        let text = String::from_utf8(f.payload.clone()).unwrap();
        (f.sequence, text, uncertain(f.sequence))
    })
    .collect()
}

/// Two stations on one frequency, 0.7 s apart. When the first one's end is lost, its call is heard
/// again during the second's over, and is said to be uncertain. When the end is heard, neither
/// happens, nor when the receiver lost the first one before the second began. The doubt passes.
#[test]
fn a_call_that_may_be_the_station_before_is_said_to_be_uncertain() {
    let (mut h, ready) = Helper::ready(false);
    if !ready.callsign {
        return;
    }
    let pcm = speech(22);
    let first = h.over("W1AAA", &pcm[..14 * 16_000]);
    let second = h.over("K2BBB", &pcm);
    let mut number = random(7);
    // A little noise: without any, the gap is not like one on the air.
    let mut heard = |end: usize, gap: usize| {
        let mut air = [&first[..first.len() - end], &vec![0; gap], &second[..]].concat();
        for s in &mut air {
            *s = s.saturating_add((number() % 2_000) as i16 - 1_000);
        }
        h.send(RX_RESET, &[]);
        let before = h.settle().0.len();
        assert_eq!(before, 0);
        let start = h.send(PING, &[]);
        assert_eq!(h.read().unwrap().kind, PONG);
        let said = h.hear(&air);
        let second_starts = start + ((air.len() - second.len()) / MODEM_SAMPLES) as u32;
        (calls(&said), second_starts)
    };

    let (lost, second_starts) = heard(EOO_SAMPLES, 5_600);
    let late: Vec<_> = lost.iter().filter(|c| c.0 > second_starts + 10).collect();
    let wrong: Vec<_> = late.iter().filter(|c| c.1 == "W1AAA").collect();
    assert!(!wrong.is_empty(), "these overs no longer show it: {lost:?}");
    assert!(wrong.iter().all(|c| c.2), "{lost:?}");
    let last = late.last().unwrap();
    assert_eq!((&last.1[..], last.2), ("K2BBB", false), "{lost:?}");
    let own = lost.iter().filter(|c| c.0 < second_starts);
    assert!(own.clone().count() > 0 && own.clone().all(|c| !c.2));

    for (end, gap) in [(0, 5_600), (EOO_SAMPLES, 20_000)] {
        let (clear, second_starts) = heard(end, gap);
        assert!(clear.iter().all(|c| !c.2), "{clear:?}");
        let call = |after: bool| if after { "K2BBB" } else { "W1AAA" };
        assert!(clear.iter().all(|c| c.1 == call(c.0 > second_starts)));
        assert_eq!(clear.last().unwrap().1, "K2BBB");
    }
}

/// How the radio audio is cut up makes no difference to what is decoded.
#[test]
fn any_size_of_radio_audio_gives_the_same_speech() {
    let (mut h, _) = Helper::ready(false);
    let air = h.over("W1AW", &speech(3));
    let whole = spoken(&h.hear(&air));
    assert!(!whole.is_empty());
    for size in [1, 7, 2_048] {
        h.send(RX_RESET, &[]);
        let mut again = Vec::new();
        for some in air.chunks(size) {
            h.send(RX_AUDIO, &to_bytes(some));
            again.extend(h.settle().0);
        }
        assert_eq!(statuses(&again).len(), air.len().div_ceil(size));
        assert!(spoken(&again) == whole, "cut into {size}");
    }
}

/// The second over carries the second call only, and starts as if it were the first. What came in
/// from the radio before, or during, our own over does not reach the receiver after it.
#[test]
fn every_over_starts_fresh_and_so_does_the_receiver_after_it() {
    let pcm = speech(10);
    let (mut fresh, ready) = Helper::ready(false);
    let second = fresh.over("K1ABC", &pcm);
    let unmixed = fresh.hear(&second);

    let (mut h, _) = Helper::ready(false);
    let first = h.over("W1AW", &pcm);
    h.hear(&first[..first.len() / 2]);
    h.send(TX_BEGIN, b"K1ABC");
    let mut air = Vec::new();
    for forty_ms in pcm.chunks_exact(SPEECH_SAMPLES) {
        h.send(RX_AUDIO, &to_bytes(&first[..MODEM_SAMPLES]));
        h.send(TX_SPEECH, &to_bytes(forty_ms));
        let f = h.read().unwrap();
        assert_eq!(f.kind, TX_MODEM, "the receiver spoke during our over");
        air.extend(to_samples(&f.payload));
    }
    h.send(RX_RESET, &[]);
    h.send(TX_END, &[]);
    air.extend(to_samples(&h.read().unwrap().payload));
    assert!(air == second, "the second over is not as a first one");

    let said = h.hear(&air);
    assert!(spoken(&said) == spoken(&unmixed));
    assert_eq!(statuses(&said), statuses(&unmixed));
    let calls = heard(&said);
    assert_eq!(calls.is_empty(), !ready.callsign);
    assert!(calls.iter().all(|c| c == "K1ABC"), "{calls:?}");
}

/// After a reset the receiver is as new: nothing of the station before is left.
#[test]
fn a_reset_forgets_the_station() {
    let (mut h, _) = Helper::ready(false);
    let air = h.over("W1AW", &speech(6));
    let (first, second) = air.split_at(3 * 8_000);
    let as_new = {
        let (mut h, _) = Helper::ready(false);
        h.hear(second)
    };
    assert!(statuses(&h.hear(first)).last().unwrap().in_sync);
    h.send(RX_RESET, &[]);
    let said = h.hear(second);
    assert_eq!(statuses(&said), statuses(&as_new));
    assert!(spoken(&said) == spoken(&as_new));
}

/// Speech is worth sending only inside an over that a good callsign began, and every frame of it
/// gives exactly one frame of modem audio. Nothing else gives any.
#[test]
fn modem_audio_only_ever_answers_speech_inside_an_over() {
    let (mut h, _) = Helper::ready(false);
    let quiet = [0; SPEECH_SAMPLES * 2];
    let refused = |h: &mut Helper, kind, payload: &[u8], reason| {
        let sequence = h.send(kind, payload);
        let (said, _) = h.settle();
        let payload = vec![reason];
        assert_eq!(
            said,
            [Frame {
                kind: REFUSED,
                sequence,
                payload
            }]
        );
    };
    refused(&mut h, TX_SPEECH, &quiet, NO_OVER);
    refused(&mut h, TX_END, &[], NO_OVER);
    let too_long = [b'A'; MAX_CALL + 1];
    let bad: [&[u8]; 7] = [
        b"", b"w1aw", b"W1 AW", b"W1AW\0", b"W1AW-7", &[0xff; 4], &too_long,
    ];
    for call in bad {
        refused(&mut h, TX_BEGIN, call, BAD_CALL);
        refused(&mut h, TX_SPEECH, &quiet, NO_OVER);
    }

    h.send(TX_BEGIN, &[b'A'; MAX_CALL]);
    assert_eq!(h.settle().0, []);
    refused(&mut h, TX_BEGIN, b"W1AW", OVER_RUNNING);
    let asked: Vec<u32> = (0..5).map(|_| h.send(TX_SPEECH, &quiet)).collect();
    let (said, _) = h.settle();
    assert!(said.iter().all(|f| f.kind == TX_MODEM));
    assert_eq!(said.iter().map(|f| f.sequence).collect::<Vec<_>>(), asked);
    h.send(TX_END, &[]);
    let (said, _) = h.settle();
    assert_eq!(said.iter().map(|f| f.kind).collect::<Vec<_>>(), [TX_EOO]);
    refused(&mut h, TX_SPEECH, &quiet, NO_OVER);
}

/// The loudest sound there is, and hiss, as speech and from the radio: it takes the worst input and
/// goes on.
#[test]
fn the_loudest_input_does_no_harm() {
    let (mut h, _) = Helper::ready(true);
    let mut number = random(3);
    let square: Vec<i16> = (0..32_000)
        .map(|n| if n / 40 % 2 == 0 { i16::MAX } else { i16::MIN })
        .collect();
    let hiss: Vec<i16> = (0..32_000).map(|_| number() as i16).collect();
    for bad in [&square, &hiss] {
        h.over("W1AW", bad);
        h.hear(bad);
    }
    // And a good over after it is received.
    let air = h.over("W1AW", &speech(3));
    assert!(spoken(&h.hear(&air)).len() > 48_000 * 2);
}
