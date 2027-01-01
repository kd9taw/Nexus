//! What the recordings have while RADEV2 is on: the voice that the operator hears, in time.

use super::*;

/// One turn of the radio loop, at the recordings' rate.
const TURN: usize = 240;
/// 40 ms of a voice at half of full scale, as the program gives it.
const VOICE: [i16; 1_920] = [16_384; 1_920];

/// The two ends of it, without a thread: RADEV2 picked, its program ready.
fn recording() -> (tempo_app::engine::Engine, FreedvRx, Receiver) {
    let mut e = engine();
    let ends = FreedvRx::with(
        e.freedv_link(),
        RxTap::new().freedv_audio(),
        || unreachable!(),
    );
    let (mut rx, _) = receiver(CARD_RATE);
    rx.rec = ends.rec.clone();
    e.select_freedv(true);
    e.freedv_tick();
    assert_eq!(turn(&ends), Some(vec![0.0; TURN]), "nobody there: silence");
    (e, ends, rx)
}

fn turn(ends: &FreedvRx) -> Option<Vec<f32>> {
    ends.for_rec(TURN)
}

fn turns(ends: &FreedvRx, n: usize) -> Vec<f32> {
    let written = (0..n).flat_map(|_| turn(ends).expect("the radio's own audio"));
    written.collect()
}

/// Where the voice begins and ends. The filter rounds the corners of a step.
fn voiced(written: &[f32]) -> (usize, usize) {
    let is_voice = |s: &f32| *s > 0.25;
    let first = written.iter().position(is_voice).expect("no voice");
    (first, written.iter().rposition(is_voice).unwrap() + 1)
}

#[test]
fn rec_has_the_rate_of_the_recordings() {
    assert_eq!(REC_RATE, crate::voice::VOICE_RATE);
}

/// The voice comes in pieces of 40 ms, some of them late. It is written without a hole, all of it, and
/// what is written is as long as the time that went by.
#[test]
fn a_voice_that_comes_in_pieces_is_written_whole() {
    let (_e, ends, mut rx) = recording();
    let mut written = Vec::new();
    // A piece every other turn, but the 6th to the 8th together, 80 ms late.
    for n in 0..40 {
        let pieces = match n {
            10 | 12 => 0,
            14 => 3,
            n => usize::from(n % 2 == 0),
        };
        (0..pieces).for_each(|_| rx.keep(&VOICE));
        written.extend(turn(&ends).unwrap());
    }
    written.extend(turns(&ends, 20));
    assert_eq!(written.len(), 60 * TURN);
    let (from, to) = voiced(&written);
    let hole = written[from..to].iter().position(|s| *s < 0.25);
    assert_eq!(hole, None, "a hole in the voice");
    let all = 20 * 480;
    assert!(to - from <= all && to - from > all - 64, "{}", to - from);
    assert!(from <= 6 * TURN, "it begins {from} samples late");
}

/// The radio answers slowly and the loop stands for 2 s, in which a station begins: its voice is where
/// it belongs, at the end of them.
#[test]
fn a_radio_loop_that_stood_still_writes_the_voice_in_its_place() {
    let (_e, ends, mut rx) = recording();
    (0..25).for_each(|_| rx.keep(&VOICE));
    let mut written = ends.for_rec(24_000).unwrap();
    written.extend(turns(&ends, 10));
    assert_eq!(written.len(), 24_000 + 10 * TURN);
    let (from, to) = voiced(&written);
    // 100 ms are kept back for pieces that come late.
    assert!((13_100..13_300).contains(&from), "{from}");
    assert!((25_000..25_300).contains(&to), "{to}");
}

/// Pitch and speed: a tone of 1 kHz is one, whatever rate the program speaks at.
#[test]
fn the_voice_has_its_pitch_and_its_speed() {
    let (_e, ends, mut rx) = recording();
    let tone = |n: usize| (n as f32 * std::f32::consts::TAU / 48.0).sin();
    let said: Vec<i16> = (0..48_000).map(|n| (tone(n) * 16_384.0) as i16).collect();
    said.chunks(1_920).for_each(|some| rx.keep(some));
    let written = turns(&ends, 60);
    let up = |w: &&[f32]| w[0] < 0.0 && w[1] >= 0.0;
    let cycles = written.windows(2).filter(up).count();
    assert!((993..=1_000).contains(&cycles), "{cycles} in a second");
}

/// The radio's own audio is written whenever that is what the operator hears, and during a transmission
/// of our own. Nothing of a voice from before comes after it.
#[test]
fn the_radios_own_audio_is_written_when_the_voice_is_not_what_is_heard() {
    type Change = fn(&mut tempo_app::engine::Engine);
    let gave_up = |e: &mut tempo_app::engine::Engine| {
        e.freedv_link().show(FreedvNativeDto {
            helper: FreedvHelper::GaveUp,
            ..Default::default()
        });
    };
    let cases: [(&str, Change, Change); 5] = [
        (
            "Band",
            |e| e.set_freedv_hear_band(true),
            |e| e.set_freedv_hear_band(false),
        ),
        (
            "another mode",
            |e| e.select_freedv(false),
            |e| e.select_freedv(true),
        ),
        (
            "another screen",
            |e| e.set_operating_mode("cw", false),
            |e| {
                e.set_operating_mode("phone", false);
                e.select_freedv(true);
            },
        ),
        (
            "our own transmission",
            |e| e.set_aprs_on_air(true),
            |e| e.set_aprs_on_air(false),
        ),
        ("RADEV2 gave up", gave_up, |e| {
            e.freedv_link().show(FreedvNativeDto::default());
        }),
    ];
    for (what, change, back) in cases {
        let (mut e, ends, mut rx) = recording();
        (0..5).for_each(|_| rx.keep(&VOICE));
        assert!(turns(&ends, 2).iter().any(|s| *s > 0.4), "premise: {what}");
        change(&mut e);
        e.freedv_tick();
        assert_eq!(turn(&ends), None, "{what}");
        (0..5).for_each(|_| rx.keep(&VOICE));
        assert_eq!(turn(&ends), None, "{what}");
        back(&mut e);
        // An over of our own is over a moment after it has gone off the air.
        let since = Instant::now();
        while turn(&ends).is_none() {
            assert!(since.elapsed() < Duration::from_secs(20), "{what}");
            e.freedv_tick();
            std::thread::sleep(Duration::from_millis(5));
        }
        assert!(is_silent(&turns(&ends, 10)), "{what}: an old voice");
    }
}

/// Without RADEV2 nothing is kept, and what was kept goes with it. Nor is more kept than the radio loop
/// could ever ask for.
#[test]
fn nothing_piles_up() {
    let (mut e, ends, mut rx) = recording();
    let kept = || ends.rec.lock().unwrap().voice.len();
    (0..2_000).for_each(|_| rx.keep(&VOICE));
    assert_eq!(kept(), REC_MOST);
    e.select_freedv(false);
    assert_eq!(turn(&ends), None);
    (0..5).for_each(|_| rx.keep(&VOICE));
    assert_eq!(kept(), 0);
}

/// Tuned away, the station before is not written to its end, as it is not heard to it.
#[test]
fn a_voice_on_its_way_to_rec_goes_with_its_station() {
    let (_e, ends, mut rx) = recording();
    (0..5).for_each(|_| rx.keep(&VOICE));
    assert!(!is_silent(&turns(&ends, 2)));
    rx.forget();
    assert!(is_silent(&turns(&ends, 10)));
}
