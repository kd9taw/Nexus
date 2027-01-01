//! Stand-ins written in shell play the program that goes wrong, so most of this needs Unix. The
//! real program is in `tests/freedv_helper.rs`.

use super::*;

/// Long enough for a crowded machine; only something that never comes gets here.
#[cfg(unix)]
const PATIENCE: Duration = Duration::from_secs(60);

/// Nothing happens by the clock but the restarts, and those not in a test's time either.
#[cfg(unix)]
fn quiet() -> Times {
    Times {
        tick: Duration::from_secs(3_600),
        restart: [Duration::from_secs(3_600); 3],
        ..TIMES
    }
}

/// Frames that the program has not answered yet.
#[cfg(target_os = "linux")]
pub(crate) fn unanswered(proc: &FreedvProc) -> usize {
    let mut state = proc.shared.lock();
    state.running().map_or(0, |run| run.unanswered.len())
}

/// Every number an operator meets.
#[test]
fn it_waits_1_5_and_30_seconds_and_no_more_often() {
    assert_eq!(TIMES.restart.map(|d| d.as_secs()), [1, 5, 30]);
    let longest = TIMES.tick * (TIMES.answer_ticks + 1);
    assert_eq!(longest, Duration::from_secs(6), "the module header says so");
}

pub(crate) mod answers {
    use super::*;

    /// A program that is ready, without the program.
    fn ready(widening: bool) -> (State, Receiver<Vec<u8>>) {
        let mut s = State::new(TIMES);
        let frames = started(&mut s, widening);
        (s, frames)
    }

    fn started(s: &mut State, widening: bool) -> Receiver<Vec<u8>> {
        let (run, frames) = Run::new(0, widening);
        s.run = Some(run);
        let hello = s.send(HELLO, &[1, 0, 0]).unwrap();
        s.answer(READY, hello, &about(widening).encode()).unwrap();
        frames
    }

    fn about(widening: bool) -> Ready {
        Ready {
            protocol: VERSION,
            library: (2, 0),
            callsign: true,
            speech_rate: if widening { 48_000 } else { 16_000 },
            program: "0.1.0".into(),
        }
    }

    const SILENCE: [u8; MODEM_SAMPLES * 2] = [0; MODEM_SAMPLES * 2];
    const SPEECH: [u8; SPEECH_SAMPLES * 2] = [0; SPEECH_SAMPLES * 2];
    const EOO: [u8; EOO_SAMPLES * 2] = [0; EOO_SAMPLES * 2];

    fn status() -> Vec<u8> {
        Status::default().encode()
    }

    /// One frame sent, then these answers to it: all are right but the last, and that one is not.
    #[test]
    fn an_answer_has_to_fit_what_was_sent() {
        let ok = status();
        let with = |at: usize, value: u8| {
            let mut s = status();
            s[at] = value;
            s
        };
        // NaN and infinity, in the last byte but one and the last of each number.
        let not_a_number = [&ok[..4], &[0xc0, 0x7f], &ok[6..]].concat();
        let infinite = [&ok[..8], &[0x80, 0x7f]].concat();
        let wide = [0; SPEECH_SAMPLES * 6];
        type Case<'a> = (u8, &'a [u8], &'a [(u8, &'a [u8])]);
        let cases: &[Case] = &[
            (RX_AUDIO, &SILENCE, &[(TX_MODEM, &SILENCE)]),
            (RX_AUDIO, &SILENCE, &[(TX_EOO, &EOO)]),
            (RX_AUDIO, &SILENCE, &[(PONG, &[0; 8])]),
            (RX_AUDIO, &SILENCE, &[(REFUSED, &[1])]),
            (RX_AUDIO, &SILENCE, &[(RX_STATUS, &ok), (RX_STATUS, &ok)]),
            (
                RX_AUDIO,
                &SILENCE,
                &[(RX_STATUS, &ok), (RX_SPEECH, &SPEECH)],
            ),
            (
                RX_AUDIO,
                &SILENCE,
                &[(RX_HEARD, b"W1AW"), (RX_HEARD, b"W1AW")],
            ),
            (
                RX_AUDIO,
                &SILENCE,
                &[(RX_HEARD, b"W1AW"), (RX_SPEECH, &SPEECH)],
            ),
            (RX_AUDIO, &SILENCE, &[(RX_HEARD, b"W1AW\n")]),
            (RX_AUDIO, &SILENCE, &[(RX_SPEECH, &wide)]),
            (RX_AUDIO, &SILENCE, &[(RX_STATUS, &with(1, 2))]),
            (RX_AUDIO, &SILENCE, &[(RX_STATUS, &not_a_number)]),
            (RX_AUDIO, &SILENCE, &[(RX_STATUS, &infinite)]),
            (TX_SPEECH, &SPEECH, &[(TX_EOO, &EOO)]),
            (TX_SPEECH, &SPEECH, &[(REFUSED, &[2])]),
            (
                TX_SPEECH,
                &SPEECH,
                &[(TX_MODEM, &SILENCE), (TX_MODEM, &SILENCE)],
            ),
            (TX_END, &[], &[(TX_EOO, &EOO), (TX_EOO, &EOO)]),
            (TX_END, &[], &[(TX_MODEM, &SILENCE)]),
            (TX_BEGIN, b"W1AW", &[(TX_MODEM, &SILENCE)]),
            (TX_BEGIN, b"W1AW", &[(REFUSED, &[3])]),
            (RX_RESET, &[], &[(RX_STATUS, &ok)]),
            (PING, &[], &[(PONG, &[0; 8]), (PONG, &[0; 8])]),
            (PING, &[], &[(READY, &[0; 9])]),
        ];
        for (n, (kind, payload, answers)) in cases.iter().enumerate() {
            let (mut s, _frames) = ready(false);
            let asked = s.send(*kind, payload).unwrap();
            let (last, first) = answers.split_last().unwrap();
            for (kind, payload) in first {
                assert!(from_program(*kind, payload.len()));
                s.answer(*kind, asked, payload)
                    .unwrap_or_else(|e| panic!("case {n}: {e}"));
            }
            assert!(s.answer(last.0, asked, last.1).is_err(), "case {n}");
        }
    }

    /// A frame may go without an answer only when the program may throw it away or never answers it.
    #[test]
    fn answers_come_in_the_order_of_the_frames() {
        for (first, payload, may_be_skipped) in [
            (RX_AUDIO, &SILENCE[..], true),
            (TX_SPEECH, &SPEECH, true),
            (TX_BEGIN, b"W1AW", true),
            (RX_RESET, &[], true),
            (TX_END, &[], false),
            (PING, &[], false),
        ] {
            let (mut s, _frames) = ready(false);
            let early = s.send(first, payload).unwrap();
            let ping = s.send(PING, &[]).unwrap();
            assert!(s.answer(PONG, ping + 1, &[0; 8]).is_err(), "not sent yet");
            let answer = s.answer(PONG, ping, &[0; 8]);
            assert_eq!(answer.is_ok(), may_be_skipped, "{first:#04x}: {answer:?}");
            if first == RX_AUDIO {
                let late = s.answer(RX_STATUS, early, &status());
                assert!(late.is_err(), "it was passed over");
            }
        }
        let (mut s, _frames) = ready(false);
        let audio = s.send(RX_AUDIO, &SILENCE).unwrap();
        let ping = s.send(PING, &[]).unwrap();
        s.answer(RX_SPEECH, audio, &SPEECH).unwrap();
        assert!(s.answer(PONG, ping, &[0; 8]).is_err(), "half answered");
    }

    /// The two counts of what was thrown away, and what it says about itself.
    #[test]
    fn what_it_says_is_reported() {
        let (mut s, _frames) = ready(true);
        let ping = s.send(PING, &[]).unwrap();
        s.answer(PONG, ping, &[7, 0, 0, 0, 1, 1, 0, 0]).unwrap();
        let report = s.report();
        assert_eq!(report.lost, [7, 257]);
        assert_eq!(
            (report.helper, report.ready),
            (Helper::Ready, Some(about(true)))
        );
    }

    #[test]
    fn a_program_for_another_nexus_is_not_ready() {
        for (widening, mut other) in [(false, about(true)), (true, about(false))] {
            let (mut s, _frames) = ready(widening);
            let run = s.run.as_mut().unwrap();
            run.ready = None;
            let hello = s.send(HELLO, &[1, 0, 0]).unwrap();
            assert!(s.answer(READY, hello, &other.encode()).is_err());
            other = about(widening);
            other.protocol += 1;
            assert!(s.answer(READY, hello, &other.encode()).is_err());
            assert!(s.report().ready.is_none());
        }
    }

    /// Speech comes out of audio that went in, 40 ms from 40 ms, with a little to spare for what
    /// the receiver still held. A frame of silence that brings a minute of speech is a flood.
    #[test]
    fn speech_is_bounded_by_the_audio_sent() {
        let (mut s, sent) = ready(false);
        let mut frames = 0;
        for _ in 0..1_000 {
            sent.try_iter().for_each(drop);
            let asked = s.send(RX_AUDIO, &SILENCE).unwrap();
            // At the pace of the radio, for ever.
            s.answer(RX_SPEECH, asked, &SPEECH).unwrap();
            s.answer(RX_STATUS, asked, &status()).unwrap();
        }
        let asked = s.send(RX_AUDIO, &SILENCE).unwrap();
        while s.answer(RX_SPEECH, asked, &SPEECH).is_ok() {
            frames += 1;
            assert!(frames <= MAX_CREDIT / MODEM_SAMPLES, "no end to it");
        }
        assert!(s.received.len() <= MAX_KEPT, "{}", s.received.len());
    }

    /// Nobody takes them: the newest are kept.
    #[test]
    fn answers_nobody_takes_do_not_pile_up() {
        let (mut s, frames) = ready(false);
        s.run.as_mut().unwrap().over = true;
        let mut asked = 0;
        for _ in 0..MAX_KEPT + 50 {
            frames.try_iter().for_each(drop);
            asked = s.send(TX_SPEECH, &SPEECH).unwrap();
            s.answer(TX_MODEM, asked, &SILENCE).unwrap();
        }
        assert_eq!(s.to_send.len(), MAX_KEPT);
        assert_eq!(s.to_send.back().unwrap().asked, asked);
    }

    fn proc(state: State) -> FreedvProc {
        FreedvProc {
            shared: Arc::new(Shared {
                launch: Launch {
                    program: Some("/no such folder/nexus-radev2".into()),
                    args: vec![],
                    widening: false,
                },
                state: Mutex::new(state),
                changed: Condvar::new(),
            }),
        }
    }

    /// A program that is ready, with speech at 48 kHz, and never says anything.
    pub(crate) fn ready_program() -> FreedvProc {
        proc(ready(true).0)
    }

    /// For the tests of the radio loop: a program that answers when a test says so.
    #[cfg(feature = "device")]
    mod served {
        use super::*;

        /// The frames for the programs below, by the address of their state.
        static FRAMES: Mutex<std::collections::BTreeMap<usize, Receiver<Vec<u8>>>> =
            Mutex::new(std::collections::BTreeMap::new());

        /// A program that is ready and answers when [`serve`] says so.
        pub(crate) fn served_program() -> FreedvProc {
            let (state, frames) = ready(true);
            let program = proc(state);
            let at = Arc::as_ptr(&program.shared) as usize;
            FRAMES.lock().unwrap().insert(at, frames);
            program
        }

        /// What the modem makes of speech, and its end signal, by their level.
        pub(crate) const AIR: i16 = 8_192;
        pub(crate) const END: i16 = 24_576;

        /// The frames `program` was sent since the last time, as kind and payload, answered unless
        /// `mute`.
        pub(crate) fn serve(program: &FreedvProc, mute: bool) -> Vec<(u8, Vec<u8>)> {
            let all = FRAMES.lock().unwrap();
            let frames = &all[&(Arc::as_ptr(&program.shared) as usize)];
            let mut sent = vec![];
            for bytes in frames.try_iter() {
                let (head, payload) = bytes.split_at(HEADER);
                let (kind, _, sequence) = header(head.try_into().unwrap(), to_program).unwrap();
                let answer = match kind {
                    RX_AUDIO => Some((RX_STATUS, status())),
                    TX_SPEECH => Some((TX_MODEM, to_bytes(&[AIR; MODEM_SAMPLES]))),
                    TX_END => Some((TX_EOO, to_bytes(&[END; EOO_SAMPLES]))),
                    _ => None,
                };
                if let Some((kind, payload)) = answer.filter(|_| !mute) {
                    let mut s = program.shared.lock();
                    s.answer(kind, sequence, &payload).unwrap();
                }
                sent.push((kind, payload.to_vec()));
            }
            sent
        }

        /// The frames `program` was sent since the last time, answered as with a station there that
        /// says `voice`, or with none. How much of the voice was given.
        pub(crate) fn serve_station(program: &FreedvProc, voice: Option<&[i16]>) -> usize {
            let all = FRAMES.lock().unwrap();
            let frames = &all[&(Arc::as_ptr(&program.shared) as usize)];
            let mut given = 0;
            for bytes in frames.try_iter() {
                let (kind, _, sequence) =
                    header(bytes[..HEADER].try_into().unwrap(), to_program).unwrap();
                if kind != RX_AUDIO {
                    continue;
                }
                let mut s = program.shared.lock();
                // 40 ms at a time, from every other 20 ms of the radio's audio.
                if let Some(voice) = voice.filter(|_| sequence % 2 == 0) {
                    s.answer(RX_SPEECH, sequence, &to_bytes(voice)).unwrap();
                    given += voice.len();
                }
                let about = Status {
                    in_sync: voice.is_some(),
                    snr_db: 10.0,
                    ..Status::default()
                };
                s.answer(RX_STATUS, sequence, &about.encode()).unwrap();
            }
            given
        }

        /// The program ends by itself; `again`: and another is ready in its place before anyone looks.
        pub(crate) fn die(program: &FreedvProc, again: bool) {
            let mut s = program.shared.lock();
            s.fail(Stopped::Ended, "");
            if again {
                let (run, _) = Run::new(1, true);
                s.run = Some(run);
                s.run.as_mut().unwrap().ready = Some((Instant::now(), about(true)));
                s.helper = Helper::Ready;
            }
        }
    }
    #[cfg(feature = "device")]
    pub(crate) use served::*;

    /// A program that ends at once, every time, and is given up within a second.
    #[cfg(all(unix, feature = "serial"))]
    pub(crate) fn broken_program() -> FreedvProc {
        let launch = Launch {
            program: Some("/bin/false".into()),
            args: Vec::new(),
            widening: true,
        };
        let restart = [Duration::from_millis(100); 3];
        FreedvProc::with(launch, Times { restart, ..TIMES })
    }

    /// What was still on its way when an over ended or the radio was tuned belongs to the past.
    #[test]
    fn answers_from_before_a_new_over_or_a_reset_are_not_handed_on() {
        let (s, _frames) = ready(false);
        let p = proc(s);
        let answer = |kind, asked, payload: &[u8]| {
            p.shared.lock().answer(kind, asked, payload).unwrap();
        };
        p.tx_begin("W1AW").unwrap();
        let taken = p.tx_speech(&[0; SPEECH_SAMPLES]).unwrap();
        let waiting = p.tx_speech(&[0; SPEECH_SAMPLES]).unwrap();
        let end = p.tx_end().unwrap();
        answer(TX_MODEM, taken, &SILENCE);
        p.tx_begin("W1AW").unwrap();
        let new = p.tx_speech(&[0; SPEECH_SAMPLES]).unwrap();
        answer(TX_MODEM, waiting, &SILENCE);
        answer(TX_EOO, end, &EOO);
        answer(TX_MODEM, new, &SILENCE);
        let asked: Vec<u32> = p.take_to_send().iter().map(|a| a.asked).collect();
        assert_eq!(asked, [new]);
        let end = p.tx_end().unwrap();
        answer(TX_EOO, end, &EOO);
        let last = p.take_to_send();
        assert_eq!((last.len(), last[0].asked, last[0].last), (1, end, true));

        let taken = p.rx_audio(&[0; 80]).unwrap();
        let waiting = p.rx_audio(&[0; 80]).unwrap();
        answer(RX_STATUS, taken, &status());
        p.rx_reset().unwrap();
        let new = p.rx_audio(&[0; 80]).unwrap();
        answer(RX_STATUS, waiting, &status());
        answer(RX_STATUS, new, &status());
        let asked: Vec<u32> = p.take_received().iter().map(|a| a.asked).collect();
        assert_eq!(asked, [new]);
    }

    /// A dial that is turned asks a hundred times a second. The program hears of it once, and once
    /// more when there was audio in between.
    #[test]
    fn a_reset_is_not_sent_twice_in_a_row() {
        let (s, frames) = ready(false);
        let p = proc(s);
        for _ in 0..2 {
            for _ in 0..1_000 {
                p.rx_reset().unwrap();
            }
            p.rx_audio(&[0; 80]).unwrap();
        }
        let kinds: Vec<u8> = frames.try_iter().map(|f| f[0]).collect();
        assert_eq!(kinds, [HELLO, RX_RESET, RX_AUDIO, RX_RESET, RX_AUDIO]);
    }

    /// What does not fit is refused here, before the program can end over it.
    #[test]
    fn only_what_fits_is_sent() {
        let (s, frames) = ready(false);
        let p = proc(s);
        let speech = [0; SPEECH_SAMPLES];
        assert_eq!(p.tx_speech(&speech), Err(NotSent::NoOver));
        assert_eq!(p.tx_end(), Err(NotSent::NoOver));
        for call in ["", "w1aw", "W1AW ", "W1AW\0", &"A".repeat(33)] {
            assert_eq!(p.tx_begin(call), Err(NotSent::BadCall), "{call:?}");
        }
        assert_eq!(p.rx_audio(&[]), Err(NotSent::BadLength));
        assert_eq!(p.rx_audio(&[0; 2_049]), Err(NotSent::BadLength));
        p.tx_begin("KH8/W1AW").unwrap();
        assert_eq!(p.tx_begin("W1AW"), Err(NotSent::OnAir));
        assert_eq!(p.rx_audio(&[0; 80]), Err(NotSent::OnAir));
        p.tx_speech(&speech).unwrap();
        p.tx_end().unwrap();
        assert_eq!(p.tx_speech(&speech), Err(NotSent::NoOver));
        p.rx_audio(&[0; 2_048]).unwrap();
        let kinds: Vec<u8> = frames.try_iter().map(|f| f[0]).collect();
        assert_eq!(kinds, [HELLO, TX_BEGIN, TX_SPEECH, TX_END, RX_AUDIO]);
    }

    /// A later program may say more than this Nexus knows. What it says about the call goes with the
    /// call, which comes before the status that tells it.
    #[test]
    fn unknown_bits_are_ignored_and_an_uncertain_call_is_marked() {
        for first in 0..=u8::MAX {
            let (mut s, _frames) = ready(false);
            let asked = s.send(RX_AUDIO, &SILENCE).unwrap();
            s.answer(RX_HEARD, asked, b"W1AW").unwrap();
            let mut said = status();
            said[0] = first;
            s.answer(RX_STATUS, asked, &said).unwrap();
            let uncertain = first & 4 != 0;
            let heard = Received::Heard {
                text: "W1AW".into(),
                uncertain,
            };
            let status = Received::Status(Status {
                in_sync: first & 1 != 0,
                over_ended: first & 2 != 0,
                call_uncertain: uncertain,
                ..Status::default()
            });
            let got: Vec<Received> = s.received.drain(..).map(|a| a.what).collect();
            assert_eq!(got, [heard, status], "{first:#010b}");
        }
    }

    /// Finite, and still nothing a screen should show.
    #[test]
    fn wild_numbers_are_brought_into_range() {
        for (snr_db, offset_hz, shown) in [
            (3e38, -3e38, (99.0, -4_000.0)),
            (-3e38, 3e38, (-99.0, 4_000.0)),
            (-7.5, 12.5, (-7.5, 12.5)),
        ] {
            let (mut s, _frames) = ready(false);
            let asked = s.send(RX_AUDIO, &SILENCE).unwrap();
            let said = Status {
                snr_db,
                offset_hz,
                ..Status::default()
            };
            s.answer(RX_STATUS, asked, &said.encode()).unwrap();
            let Received::Status(got) = s.received[0].what else {
                panic!("{:?}", s.received);
            };
            assert_eq!((got.snr_db, got.offset_hz), shown);
        }
    }

    /// It answers without reading, so nothing is without an answer while its pipe stands still.
    #[test]
    fn what_waits_for_the_pipe_is_bounded() {
        let (mut s, frames) = ready(false);
        let mut sent = 0;
        while let Ok(asked) = s.send(RX_AUDIO, &SILENCE) {
            s.answer(RX_STATUS, asked, &status()).unwrap();
            sent += 1;
            assert!(sent <= MAX_WAITING, "no end to it");
        }
        assert_eq!(s.send(RX_AUDIO, &SILENCE), Err(NotSent::Behind));
        assert!(s.run.as_ref().unwrap().unanswered.is_empty());
        frames.try_iter().for_each(drop);
        s.send(RX_AUDIO, &SILENCE).unwrap();
    }

    /// As many frames as may wait, and it is still asked for a sign of life: one that works answers
    /// and is left alone, one that does not is found out.
    #[test]
    fn it_is_asked_also_when_it_is_far_behind() {
        for works in [true, false] {
            let (mut s, frames) = ready(false);
            while s.send(TX_BEGIN, b"W1AW").is_ok() {}
            s.tick();
            let last = frames.try_iter().last().unwrap();
            assert_eq!(last[0], PING);
            if works {
                s.answer(PONG, s.sequence, &[0; 8]).unwrap();
            }
            for _ in 0..TIMES.answer_ticks {
                s.tick();
            }
            assert_eq!(s.run.is_some(), works);
        }
    }

    /// Too far behind to be told of a change of frequency: what waits and what still comes belong to
    /// the old one all the same.
    #[test]
    fn a_reset_that_is_refused_still_drops_the_old_answers() {
        let (s, _frames) = ready(false);
        let p = proc(s);
        let taken = p.rx_audio(&[0; 80]).unwrap();
        let late = p.rx_audio(&[0; 80]).unwrap();
        let mut s = p.shared.lock();
        s.answer(RX_STATUS, taken, &status()).unwrap();
        while s.send(PING, &[]).is_ok() && s.run.as_ref().unwrap().unanswered.len() < MAX_UNANSWERED
        {
        }
        drop(s);
        assert_eq!(p.rx_reset(), Err(NotSent::Behind));
        assert_eq!(p.take_received(), []);
        p.shared.lock().answer(RX_STATUS, late, &status()).unwrap();
        assert_eq!(p.take_received(), []);
    }

    /// How a program stops, and which try comes after it (0: none, it stays off). The three
    /// sentences at [`State::fail`], one case or more for each.
    #[test]
    fn it_goes_off_when_it_dies_in_every_over_and_not_when_it_dies_once_a_day() {
        // Long after it was ready, or soon.
        for (long, how, tries) in [
            // At once, again and again.
            (false, "rrrr", [1, 2, 3, 0]),
            (false, "oooo", [1, 2, 3, 0]),
            // Once a day while it receives.
            (true, "rrrr", [1, 1, 1, 1]),
            // In every over, or before the last audio of every over, however far apart they are.
            (true, "oooo", [1, 2, 3, 0]),
            (true, "eeee", [1, 2, 3, 0]),
            // Once a day in an over, after others that were carried to their end.
            (true, "cccc", [1, 1, 1, 1]),
            (true, "oocr", [1, 2, 1, 1]),
            // The end of every over left without an answer, and the next question answered.
            (true, "ssss", [1, 2, 3, 0]),
        ] {
            let mut s = State::new(TIMES);
            s.times.healthy = Duration::from_secs(if long { 0 } else { 3_600 });
            let p = proc(s);
            let mut got = Vec::new();
            for c in how.chars() {
                let _frames = started(&mut p.shared.lock(), false);
                if c == 'c' {
                    p.tx_begin("W1AW").unwrap();
                    let end = p.tx_end().unwrap();
                    p.shared.lock().answer(TX_EOO, end, &EOO).unwrap();
                }
                if c != 'r' {
                    p.tx_begin("W1AW").unwrap();
                }
                if matches!(c, 'e' | 's') {
                    p.tx_end().unwrap();
                }
                let mut problem = String::new();
                if c == 's' {
                    let mut s = p.shared.lock();
                    let ping = s.send(PING, &[]).unwrap();
                    problem = s.answer(PONG, ping, &[0; 8]).unwrap_err();
                }
                p.shared.lock().fail(Stopped::Ended, &problem);
                let r = p.report();
                assert_eq!((r.tries, r.attempt > 0), (3, true));
                got.push(if r.helper == Helper::GaveUp {
                    assert_eq!(r.attempt, r.tries, "what the screen says of it");
                    0
                } else {
                    r.attempt
                });
            }
            assert_eq!(got, tries, "{how} long {long}");
        }
        // The days on which it only receives do not make the overs forgotten.
        let mut s = State::new(TIMES);
        s.times.healthy = Duration::ZERO;
        let p = proc(s);
        for c in "orororo".chars() {
            assert_ne!(p.report().helper, Helper::GaveUp);
            let _frames = started(&mut p.shared.lock(), false);
            if c == 'o' {
                p.tx_begin("W1AW").unwrap();
            }
            p.shared.lock().fail(Stopped::Ended, "");
        }
        assert_eq!(p.report().helper, Helper::GaveUp);
        // And whoever asks for a new start gets all the tries again.
        p.start_again();
        let _frames = started(&mut p.shared.lock(), false);
        p.tx_begin("W1AW").unwrap();
        p.shared.lock().fail(Stopped::Ended, "");
        assert_eq!(p.report().attempt, 1);
    }

    /// The reason is there before the program can notice that nobody reads its stderr any more. It
    /// ends of that, and the end would be taken for the reason.
    #[test]
    fn too_much_on_stderr_is_reported_before_the_pipe_closes() {
        struct Flood(Arc<Shared>);
        impl Read for Flood {
            fn read(&mut self, to: &mut [u8]) -> std::io::Result<usize> {
                to.fill(b'\n');
                Ok(to.len())
            }
        }
        impl Drop for Flood {
            fn drop(&mut self) {
                self.0.fail(0, Stopped::Ended, "");
            }
        }
        let (s, _frames) = ready(false);
        let p = proc(s);
        let flood = Flood(p.shared.clone());
        watch_stderr(flood, &p.shared, 0, &Mutex::new(Said::default()));
        assert_eq!(p.report().stopped, Some(Stopped::Wrong));
    }

    /// The system refused the thread that starts the program. Asked again, it is made.
    #[test]
    fn starting_again_works_without_a_supervisor() {
        let mut s = State::new(TIMES);
        s.helper = Helper::GaveUp;
        let p = proc(s);
        p.start_again();
        let start = Instant::now();
        while p.report().helper == Helper::Starting {
            assert!(start.elapsed() < Duration::from_secs(60), "for ever");
            std::thread::sleep(Duration::from_millis(1));
        }
        assert_eq!(p.report().helper, Helper::Absent);
    }

    /// Text for the screen is one short line, whatever was sent.
    #[test]
    fn words_are_made_fit_to_show() {
        assert_eq!(plain(" a\r\nb\x1b[2J\0 "), "a  b [2J");
        assert_eq!(plain(&"é".repeat(5_000)).chars().count(), MAX_WORDS);
        let mut s = State::new(TIMES);
        s.has_stopped(Stopped::Silent, "\n");
        assert!(!s.last_words.is_empty(), "there is always a reason");
    }
}

/// It has its own place in each kind of package, beside the Hamlib programs.
#[test]
fn it_is_found_where_each_package_puts_it() {
    for (exe, place) in [
        ("Nexus", "resources/freedv/nexus-radev2.exe"),
        ("bin/Nexus", "lib/Nexus/resources/freedv/nexus-radev2"),
        (
            "Contents/MacOS/Nexus",
            "Contents/Resources/resources/freedv/nexus-radev2",
        ),
    ] {
        let root = folder(&exe.replace('/', "-"));
        let (exe, place) = (root.join(exe), root.join(place));
        let dir = exe.parent().unwrap();
        std::fs::create_dir_all(dir).unwrap();
        std::fs::create_dir_all(place.parent().unwrap()).unwrap();
        assert_eq!(bundled_in(dir, "Nexus"), None);
        // The name it had before, which an update may leave there: never started.
        let before = place.to_str().unwrap().replace(NAME, "nexus-freedv");
        std::fs::write(before, "").unwrap();
        assert_eq!(bundled_in(dir, "Nexus"), None);
        std::fs::write(&place, "").unwrap();
        let found = bundled_in(dir, "Nexus").expect("not found");
        assert_eq!(found.canonicalize().unwrap(), place.canonicalize().unwrap());
        std::fs::remove_dir_all(&root).unwrap();
    }
}

/// All of Nexus that this module names. It has no way to a radio, a sound device or the engine
/// but through one of these, and none of them is one.
#[test]
fn it_uses_nothing_that_could_key_a_radio() {
    let used = |source: &str| {
        let code = source.lines().filter(|l| !l.trim_start().starts_with("//"));
        let mut all = std::collections::BTreeSet::new();
        for line in code {
            for root in [
                "crate::",
                "super::",
                "tempo_",
                "cpal",
                "serialport",
                "libc::",
            ] {
                for (at, _) in line.match_indices(root) {
                    let path =
                        line[at..].split(|c: char| !(c.is_alphanumeric() || "_:".contains(c)));
                    all.insert(path.take(1).collect::<String>());
                }
            }
        }
        all.into_iter().collect::<Vec<_>>()
    };
    let expected = [
        "crate::proc_util::assign_kill_on_close_job",
        "crate::proc_util::bundled_candidates",
        "crate::proc_util::child_has_ended",
        "crate::proc_util::orphan_ledger::forget",
        "crate::proc_util::orphan_ledger::record",
        "tempo_core::applog::info",
        "tempo_core::process::command",
    ];
    assert_eq!(used(include_str!("../freedv_proc.rs")), expected);
    assert!(used(include_str!("../../../freedv-helper/src/protocol.rs")).is_empty());
    let bad = "use crate::rig::Rig;\nuse tempo_app::engine::Engine;";
    assert_eq!(used(bad), ["crate::rig::Rig", "tempo_app::engine::Engine"]);
}

/// A folder of this test run's own.
fn folder(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("freedv-proc-{}-{name}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[cfg(unix)]
mod unix {
    use super::*;

    /// Shell for the right answer to HELLO, under the number it came with.
    const GREET: &str = r"
        head -c 4 >/dev/null; printf '\201\0\012\0'; head -c 4; head -c 3 >/dev/null
        printf '\001\0\002\0\001\200\076\0\0t'";

    /// A stand-in for the program: this shell script. One whose stdout goes elsewhere keeps the pipe
    /// open as `3`, or it would have ended as far as anybody can tell. It writes its process number to a file first.
    struct StandIn {
        proc: Option<FreedvProc>,
        dir: PathBuf,
    }

    impl StandIn {
        fn new(name: &str, script: &str, times: Times) -> Self {
            let dir = folder(name);
            let script = format!("cd {}; echo $$ >> pids; {script}", dir.display());
            let launch = Launch {
                program: Some("/bin/sh".into()),
                args: vec!["-c".into(), script],
                widening: false,
            };
            Self {
                proc: Some(FreedvProc::with(launch, times)),
                dir,
            }
        }

        fn proc(&self) -> &FreedvProc {
            self.proc.as_ref().unwrap()
        }

        fn until(&self, helper: Helper) -> Report {
            wait_for(&format!("{helper:?}"), || {
                Some(self.proc().report()).filter(|r| r.helper == helper)
            })
        }

        /// The process number of every start so far.
        fn pids(&self) -> Vec<i32> {
            pids(&self.dir)
        }

        fn all_gone(&self) {
            wait_for("the program's end", || {
                (!self.pids().iter().any(|p| alive(*p))).then_some(())
            });
        }
    }

    impl Drop for StandIn {
        fn drop(&mut self) {
            drop(self.proc.take());
            if !std::thread::panicking() {
                self.all_gone();
                std::fs::remove_dir_all(&self.dir).unwrap();
            }
        }
    }

    /// Ends every program that wrote its number to `pids` here when the test is red. When it is green
    /// they have gone, and their numbers may be another's.
    struct EndThem<'a>(&'a Path);

    impl Drop for EndThem<'_> {
        fn drop(&mut self) {
            if std::thread::panicking() {
                for pid in pids(self.0) {
                    // SAFETY: a stand-in this test started, which ends by itself after a minute.
                    unsafe { libc::kill(pid, libc::SIGKILL) };
                }
            }
        }
    }

    fn pids(dir: &Path) -> Vec<i32> {
        let all = std::fs::read_to_string(dir.join("pids")).unwrap_or_default();
        all.lines().map(|l| l.parse().unwrap()).collect()
    }

    fn wait_for<T>(what: &str, mut ready: impl FnMut() -> Option<T>) -> T {
        let start = Instant::now();
        loop {
            if let Some(it) = ready() {
                return it;
            }
            assert!(start.elapsed() < PATIENCE, "still waiting for {what}");
            std::thread::sleep(Duration::from_millis(1));
        }
    }

    /// Also a process that has ended and nobody has waited for.
    fn alive(pid: i32) -> bool {
        // SAFETY: signal 0 is sent to nobody; it only asks.
        unsafe { libc::kill(pid, 0) == 0 }
    }

    fn kill(pid: i32) {
        // SAFETY: a process this test started and has seen alive.
        assert_eq!(unsafe { libc::kill(pid, libc::SIGKILL) }, 0);
    }

    /// Nothing here goes by the clock (it is asked for a sign of life once an hour), so what is
    /// noticed is noticed by reading. Each then waits, so that it is gone only if it was ended.
    #[test]
    fn what_it_does_wrong_is_reported_and_it_is_ended() {
        for (name, does, why) in [
            // A type there is not, a length its type cannot have, and a second byte that is not 0.
            ("type", r"printf '\177\0\0\0\0\0\0\0'", Stopped::Wrong),
            ("length", r"printf '\202\0\013\0\0\0\0\0'", Stopped::Wrong),
            ("longer", r"printf '\211\0\377\377\0\0\0\0'", Stopped::Wrong),
            ("byte", r"printf '\210\001\010\0\0\0\0\0'", Stopped::Wrong),
            // Right in itself, but it answers nothing.
            (
                "order",
                r"printf '\210\0\010\0\002\0\0\0\0\0\0\0\0\0\0\0'",
                Stopped::Wrong,
            ),
            (
                "flood",
                "while :; do printf 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'; done",
                Stopped::Wrong,
            ),
            (
                "stderr",
                "exec yes aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa 3>&1 >&2",
                Stopped::Wrong,
            ),
            (
                "fatal",
                r"printf '\211\0\004\0\0\0\0\0oh\nx'",
                Stopped::Fatal,
            ),
            ("ended", "exec >&-", Stopped::Ended),
        ] {
            let script = format!("{GREET}; {does}; exec sleep 600");
            let it = StandIn::new(name, &script, quiet());
            let report = it.until(Helper::Restarting);
            assert_eq!(report.stopped, Some(why), "{name}: {report:?}");
            assert!(!report.last_words.is_empty(), "{name}");
            assert_eq!(report.attempt, 1, "{name}");
            assert!(report.ready.is_none(), "{name}");
            assert_eq!(it.proc().rx_audio(&[0; 80]), Err(NotSent::NotRunning));
            it.all_gone();
            assert_eq!(it.pids().len(), 1, "{name}");
        }
    }

    /// What it says counts, not the code it ends with, which can be 0 or 2 then. Without a word 2 is
    /// what the stand-in says that is built where FreeDV is left out.
    #[test]
    fn a_fatal_problem_is_reported_whatever_the_exit_code() {
        for greet in ["", GREET] {
            for code in [0, 2] {
                let script = format!(r"{greet}; printf '\211\0\2\0\0\0\0\0oh'; exit {code}");
                let script = script.trim_start_matches("; ");
                let it = StandIn::new(&format!("fatal-{code}-{}", greet.len()), script, quiet());
                let report = wait_for("its end", || {
                    let r = it.proc().report();
                    (!matches!(r.helper, Helper::Starting | Helper::Ready)).then_some(r)
                });
                let got = (report.helper, report.stopped, report.last_words.as_str());
                assert_eq!(
                    got,
                    (Helper::Restarting, Some(Stopped::Fatal), "oh"),
                    "{code}"
                );
            }
        }
    }

    /// A program of its own holds its pipes, so that they tell nothing. It is asked for a sign of life
    /// once an hour here, so only a look at the program itself can show it.
    #[test]
    fn an_exit_is_noticed_although_a_child_holds_the_pipes() {
        let script = format!("{GREET}; sleep 30 & exit 3");
        let it = StandIn::new("child", &script, quiet());
        it.until(Helper::Ready);
        let start = Instant::now();
        let report = it.until(Helper::Restarting);
        assert_eq!(report.stopped, Some(Stopped::Ended));
        let took = start.elapsed();
        assert!(took < Duration::from_secs(15), "{took:?}, by the child");
    }

    /// Before it is greeted as well as after, and while the caller has sent it nothing.
    #[test]
    fn one_that_hangs_is_reported_and_ended() {
        for (name, script) in [("deaf", ""), ("hung", GREET)] {
            let times = Times {
                tick: Duration::from_millis(200),
                ..quiet()
            };
            let it = StandIn::new(name, &format!("{script}\n exec sleep 600"), times);
            let report = it.until(Helper::Restarting);
            assert_eq!(report.stopped, Some(Stopped::Silent), "{name}: {report:?}");
            it.all_gone();
        }
    }

    /// And one that answers is left alone, however long it is asked.
    #[test]
    fn one_that_answers_is_not_taken_for_hung() {
        let pong =
            r"head -c 4 >/dev/null; printf '\210\0\010\0'; head -c 4; printf '\0\0\0\0\0\0\0\0'";
        let times = Times {
            tick: Duration::from_millis(100),
            // On a crowded machine a shell may take its time.
            answer_ticks: 100,
            ..quiet()
        };
        let script = format!("{GREET}; while :; do {pong}; echo >> pongs; done");
        let it = StandIn::new("pong", &script, times);
        it.until(Helper::Ready);
        wait_for("answers", || {
            let n = std::fs::read(it.dir.join("pongs")).map_or(0, |b| b.len());
            (n > 10).then_some(())
        });
        let run = |s: &State| s.run.as_ref().map(|r| r.unanswered.len());
        assert!(run(&it.proc().shared.lock()).is_some_and(|n| n <= 1));
        assert_eq!(it.proc().report().helper, Helper::Ready);
    }

    /// After each of the three waits, then no more, with the reason, until somebody asks.
    #[test]
    fn it_starts_three_times_more_and_then_stays_off() {
        let restart = [300, 600, 900].map(Duration::from_millis);
        let times = Times { restart, ..quiet() };
        let script = "date +%s%N >> times; echo 'the coder is broken' >&2; exit 3";
        let it = StandIn::new("restart", script, times);
        let report = it.until(Helper::GaveUp);
        assert_eq!(report.stopped, Some(Stopped::Ended));
        assert_eq!(report.last_words, "the coder is broken");
        assert_eq!((report.attempt, report.retry_in_secs), (3, None));
        assert_eq!(it.pids().len(), 4);
        std::thread::sleep(Duration::from_secs(1));
        assert_eq!(it.pids().len(), 4, "it was started again");

        // macOS has no nanoseconds in `date`; there the count above has to do.
        if cfg!(target_os = "linux") {
            let all = std::fs::read_to_string(it.dir.join("times")).unwrap();
            let all: Vec<u64> = all.lines().map(|l| l.parse().unwrap()).collect();
            for (two, wait) in all.windows(2).zip(restart) {
                let waited = Duration::from_nanos(two[1] - two[0]);
                assert!(waited >= wait, "{waited:?} instead of {wait:?}");
            }
        }
        it.proc().start_again();
        wait_for("a new start", || (it.pids().len() > 4).then_some(()));
        assert_eq!(it.until(Helper::GaveUp).attempt, 3);
        assert_eq!(it.pids().len(), 8, "with all its waits");
    }

    /// The seconds shown count down from the wait that is running.
    #[test]
    fn the_wait_is_shown() {
        let it = StandIn::new("shown", "exit 1", quiet());
        let report = it.until(Helper::Restarting);
        let left = report.retry_in_secs.unwrap();
        assert!((3_500..=3_600).contains(&left), "{left}");
    }

    /// One that worked for long has not failed often.
    #[test]
    fn a_long_healthy_run_starts_the_count_again() {
        for (healthy, attempt) in [(Duration::ZERO, 1), (Duration::from_secs(600), 2)] {
            let restart = [Duration::from_millis(1); 3];
            let times = Times {
                healthy,
                restart,
                ..quiet()
            };
            let it = StandIn::new("healthy", &format!("{GREET}; exec sleep 600"), times);
            it.until(Helper::Ready);
            kill(it.pids()[0]);
            wait_for("the second", || (it.pids().len() == 2).then_some(()));
            it.until(Helper::Ready);
            it.proc().shared.lock().times.restart = [Duration::from_secs(600); 3];
            kill(it.pids()[1]);
            assert_eq!(it.until(Helper::Restarting).attempt, attempt);
        }
    }

    /// An over that was running is over. The new program is not told of it, and speech from a
    /// caller that has not noticed goes nowhere.
    #[test]
    fn it_is_never_started_into_an_over() {
        let restart = [Duration::from_millis(100); 3];
        let script = format!("{GREET}; exec cat 3>&1 > got-$$");
        let it = StandIn::new("over", &script, Times { restart, ..quiet() });
        let got = |pid: i32| std::fs::read(it.dir.join(format!("got-{pid}"))).unwrap_or_default();
        let speech = [1; SPEECH_SAMPLES];
        it.until(Helper::Ready);
        it.proc().tx_begin("W1AW").unwrap();
        it.proc().tx_speech(&speech).unwrap();
        let first = it.pids()[0];
        let length = 2 * HEADER + 4 + SPEECH_SAMPLES * 2;
        wait_for("the over", || (got(first).len() == length).then_some(()));
        kill(first);

        // Speech goes on being given all the while, as from a held PTT.
        wait_for("the second program", || {
            let ready = it.pids().len() == 2 && it.proc().report().helper == Helper::Ready;
            let sent = it.proc().tx_speech(&speech);
            // The first may live for a moment yet.
            assert!(it.pids().len() < 2 || sent.is_err(), "{sent:?}");
            ready.then_some(())
        });
        assert_eq!(it.proc().tx_speech(&speech), Err(NotSent::NoOver));
        assert_eq!(it.proc().tx_end(), Err(NotSent::NoOver));
        assert_eq!(it.proc().take_to_send(), []);
        it.proc().rx_audio(&[0; 80]).unwrap();
        let second = it.pids()[1];
        wait_for("the audio", || {
            (got(second).len() >= HEADER + 160).then_some(())
        });
        let got = got(second);
        assert_eq!((got[0], got.len()), (RX_AUDIO, HEADER + 160));
    }

    /// The caller does not wait for that, not even for one that does not listen.
    #[test]
    fn closing_freedv_ends_it() {
        let mut closed = Vec::new();
        for (name, last) in [
            ("polite", "exec cat 3>&1 > /dev/null"),
            ("stuck", "exec sleep 600"),
            ("waiting", "exit 1"),
        ] {
            let goodbye = Duration::from_secs(3);
            let restart = [Duration::from_secs(2); 3];
            let times = Times {
                goodbye,
                restart,
                ..quiet()
            };
            let mut it = StandIn::new(name, &format!("{GREET}; {last}"), times);
            if name == "waiting" {
                it.until(Helper::Restarting);
            } else {
                it.until(Helper::Ready);
            }
            let start = Instant::now();
            drop(it.proc.take());
            let took = start.elapsed();
            assert!(
                took < Duration::from_secs(1),
                "{name}: closing took {took:?}"
            );
            it.all_gone();
            closed.push(it);
        }
        // Longer than the wait for a new start.
        std::thread::sleep(Duration::from_secs(3));
        for it in closed {
            assert_eq!(it.pids().len(), 1, "started again after closing");
        }
    }

    /// It reads nothing at all, so its pipe is full after 64 kB: whoever writes to that waits for
    /// ever. The caller gets far more than that off its hands, then a refusal, and never waits.
    #[test]
    fn a_caller_never_waits() {
        let start = Instant::now();
        let it = StandIn::new("full", &format!("{GREET}; exec sleep 600"), quiet());
        assert!(
            start.elapsed() < Duration::from_secs(1),
            "{:?}",
            start.elapsed()
        );
        it.until(Helper::Ready);
        let start = Instant::now();
        let mut sent = 0;
        while it.proc().rx_audio(&[0; 2_048]).is_ok() {
            sent += 1;
        }
        assert_eq!(sent, MAX_AUDIO_UNANSWERED);
        assert_eq!(it.proc().rx_audio(&[0; 80]), Err(NotSent::Behind));
        it.proc().rx_reset().unwrap();
        it.proc().tx_begin("W1AW").unwrap();
        assert_eq!(
            it.proc().tx_speech(&[0; SPEECH_SAMPLES]),
            Err(NotSent::Behind)
        );
        it.proc().tx_end().unwrap();
        it.proc().take_received();
        it.proc().take_to_send();
        it.proc().report();
        let took = start.elapsed();
        assert!(took < Duration::from_secs(2), "{took:?} for all of it");
    }

    /// Not there, or there as the stand-in that is built where FreeDV is left out: said once, and
    /// not tried again and again. A program that ends the same way after it spoke is a failure.
    #[test]
    fn without_the_program_there_is_no_freedv_and_no_error_loop() {
        let restart = [Duration::from_millis(1); 3];
        let missing = std::env::temp_dir().join("no-such-folder/nexus-radev2");
        let launch = Launch {
            program: Some(missing),
            args: vec![],
            widening: false,
        };
        let proc = FreedvProc::with(launch, Times { restart, ..quiet() });
        let report = wait_for("absent", || {
            Some(proc.report()).filter(|r| r.helper != Helper::Starting)
        });
        assert_eq!((report.helper, report.attempt), (Helper::Absent, 0));

        // The system says "not found" of this one too: what it needs to run is missing.
        let dir = folder("no-loader");
        let there = dir.join(NAME);
        write_program(&there, "#!/no/such/loader\n");
        let launch = Launch {
            program: Some(there),
            args: vec![],
            widening: false,
        };
        let proc = FreedvProc::with(launch, Times { restart, ..quiet() });
        let report = wait_for("its failure", || {
            Some(proc.report()).filter(|r| r.helper == Helper::GaveUp)
        });
        assert_eq!(report.stopped, Some(Stopped::NotStarted));
        assert!(!report.last_words.is_empty());
        std::fs::remove_dir_all(&dir).unwrap();

        let left_out = "echo 'built without the FreeDV library' >&2; exit 2";
        let it = StandIn::new("left-out", left_out, Times { restart, ..quiet() });
        let report = it.until(Helper::Absent);
        assert_eq!(report.last_words, "built without the FreeDV library");
        std::thread::sleep(Duration::from_millis(300));
        assert_eq!(it.pids().len(), 1);

        let script = format!("{GREET}; exit 2");
        let it = StandIn::new("not-left-out", &script, Times { restart, ..quiet() });
        it.until(Helper::GaveUp);
        assert_eq!(it.pids().len(), 4);
    }

    /// A panic takes three lines, and the second is the one to show.
    #[test]
    fn its_last_words_are_the_ones_that_say_something() {
        let sizes = "rade_open: model_file= (ignored)\nrade_open: V2 Nmf=320\n";
        let panic = "thread 'main' panicked at src/x.rs:1:2:\nno decoder\nnote: run with\n";
        for (text, words) in [
            (panic.to_string(), "no decoder"),
            (format!("{sizes}first\n{panic}{sizes}"), "no decoder"),
            (sizes.to_string(), ""),
            ("rade_open: failed to".to_string(), "rade_open: failed to"),
        ] {
            let said = Mutex::new(Said::default());
            assert!(!read_stderr(text.as_bytes(), &said));
            let said = said.into_inner().unwrap();
            assert_eq!((said.best.1.as_str(), said.complete), (words, true));
        }
    }

    /// Three times nearly all that is allowed in a second, with time in between. What counts is how
    /// fast it comes, not how much there has been since it was started.
    #[test]
    fn stderr_has_no_limit_for_a_long_life() {
        struct Now(u32, usize);
        impl Read for Now {
            fn read(&mut self, to: &mut [u8]) -> std::io::Result<usize> {
                if self.1 == 0 {
                    if self.0 == 0 {
                        return Ok(0);
                    }
                    std::thread::sleep(Duration::from_millis(1_100));
                    *self = Now(self.0 - 1, MAX_STDERR * 9 / 10);
                }
                let n = to.len().min(self.1);
                to[..n].fill(b'\n');
                self.1 -= n;
                Ok(n)
            }
        }
        let said = Mutex::new(Said::default());
        assert!(!read_stderr(Now(3, 0), &said), "too much for its life");
    }

    /// What the system shows of it: no variable, and neither its folder nor its name lead to the user.
    #[cfg(target_os = "linux")]
    #[test]
    fn it_is_given_nothing_that_names_the_user() {
        let args = ["-c", "exec sleep 600"].map(String::from);
        let process = Process::start(Path::new("/bin/sh"), &args).unwrap();
        let of = PathBuf::from(format!("/proc/{}", process.child.id()));
        // Its last form: while one program becomes another the system shows no variables.
        wait_for("sleep", || {
            let line = std::fs::read(of.join("cmdline")).unwrap();
            line.starts_with(b"sleep\0").then_some(())
        });
        let names = String::from_utf8(std::fs::read(of.join("environ")).unwrap()).unwrap();
        assert!(
            std::env::vars_os().count() > 0,
            "there was nothing to leave out"
        );
        // `sh` adds PWD for the `sleep` it becomes, and nothing else may be there.
        let names: Vec<&str> = names.split('\0').filter(|v| !v.is_empty()).collect();
        assert!(
            names.iter().all(|v| ["PWD=/", "OLDPWD=/"].contains(v)),
            "{names:?}"
        );
        assert_eq!(std::fs::read_link(of.join("cwd")).unwrap(), Path::new("/"));
    }

    /// Written by a shell of its own: a program another test is starting could otherwise hold the
    /// file open for writing, and then the system does not start it.
    fn write_program(at: &Path, script: &str) {
        let write = r#"printf %s "$1" > "$2" && chmod 755 "$2""#;
        let status = tempo_core::process::command("/bin/sh")
            .args(["-c", write, "sh", script])
            .arg(at)
            .status();
        assert!(status.unwrap().success());
    }

    /// Set for the two tests below when they play Nexus: the folder to work in, and how many
    /// milliseconds after FreeDV was closed it quits.
    const PLAY: &str = "NEXUS_FREEDV_TEST_FOLDER";
    const QUIT: &str = "NEXUS_FREEDV_TEST_QUIT";

    #[test]
    #[ignore = "plays the Nexus that is killed or quits, for the test below"]
    fn play_a_nexus_that_goes() {
        let Some(dir) = std::env::var_os(PLAY).map(PathBuf::from) else {
            return;
        };
        crate::proc_util::init_orphan_ledger(dir.join("ledger"));
        let launch = Launch {
            program: Some(dir.join(NAME)),
            args: vec![],
            widening: false,
        };
        let proc = FreedvProc::with(launch, quiet());
        wait_for("ready", || {
            (proc.report().helper == Helper::Ready).then_some(())
        });
        std::fs::write(dir.join("ready"), "").unwrap();
        if let Ok(ms) = std::env::var(QUIT) {
            drop(proc);
            std::thread::sleep(Duration::from_millis(ms.parse().unwrap()));
            crate::proc_util::kill_leftover_daemons();
            std::process::exit(0);
        }
        std::thread::sleep(PATIENCE * 2);
    }

    #[test]
    #[ignore = "plays the next start of Nexus, for the test below"]
    fn play_the_next_nexus() {
        if let Some(dir) = std::env::var_os(PLAY) {
            crate::proc_util::init_orphan_ledger(Path::new(&dir).join("ledger"));
        }
    }

    /// Shell for being stuck: a minute at most, or it would outlive a test that is cut off.
    const STUCK: &str = "i=0; while [ $i -lt 600 ]; do sleep 0.1; i=$((i+1)); done";

    /// One that works ends with its stdin (`tests/freedv_helper.rs`). This one is stuck: it reads
    /// nothing and does not end when it is asked to. Nexus is killed, or FreeDV is closed and Nexus
    /// quits before, while and after it is waited for: whatever is left of it, the next Nexus ends.
    #[test]
    fn a_stuck_one_does_not_outlive_nexus_for_long() {
        for quit in [None, Some(0), Some(50), Some(300), Some(600), Some(3_000)] {
            let dir = folder(&format!("orphan-{quit:?}"));
            let pids_file = dir.join("pids");
            let script = format!(
                "#!/bin/sh\ntrap '' TERM\necho $$ >> '{}'\n{GREET}\n{STUCK}\n",
                pids_file.display()
            );
            write_program(&dir.join(NAME), &script);
            let _end = EndThem(&dir);
            let play = |test: &str| {
                let mut nexus = tempo_core::process::command(std::env::current_exe().unwrap());
                if let Some(ms) = quit {
                    nexus.env(QUIT, ms.to_string());
                }
                nexus
                    .args(["--ignored", "--exact"])
                    .arg(format!("freedv_proc::tests::unix::{test}"))
                    .env(PLAY, &dir)
                    .stdout(Stdio::null())
                    .spawn()
                    .unwrap()
            };
            let mut nexus = play("play_a_nexus_that_goes");
            wait_for("the first Nexus", || {
                dir.join("ready").exists().then_some(())
            });
            let [pid] = pids(&dir)[..] else {
                panic!("{:?}", pids(&dir));
            };
            if quit.is_none() {
                assert!(play("play_the_next_nexus").wait().unwrap().success());
                assert!(alive(pid), "a second Nexus ended the program of the first");
                nexus.kill().unwrap();
            }
            nexus.wait().unwrap();
            if quit.is_none() {
                std::thread::sleep(Duration::from_millis(300));
                assert!(alive(pid), "it was not stuck, so this proves nothing");
            }
            // Long after closing it is gone and off the ledger: nothing is left to the next Nexus.
            if quit == Some(3_000) {
                assert!(!alive(pid), "it was never ended");
                assert!(!dir.join(format!("ledger/{pid}.pid")).exists());
            }
            // A record whose number has gone to a program that is not ours.
            let mut other = tempo_core::process::command("sleep")
                .arg("600")
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .unwrap();
            let record = dir.join(format!("ledger/{}.pid", other.id()));
            std::fs::write(&record, format!("{} {NAME}", nexus.id())).unwrap();

            assert!(play("play_the_next_nexus").wait().unwrap().success());
            wait_for(&format!("its end, {quit:?}"), || {
                (!alive(pid)).then_some(())
            });
            assert!(other.try_wait().unwrap().is_none(), "it ended another's");
            other.kill().unwrap();
            other.wait().unwrap();
            let left = std::fs::read_dir(dir.join("ledger")).unwrap().count();
            assert_eq!(left, 0, "records left, {quit:?}");
            std::fs::remove_dir_all(&dir).unwrap();
        }
    }

    /// One that a Nexus from before the program's change of name left running, on its ledger by the
    /// name of then: the first Nexus after the update ends it.
    #[test]
    fn one_left_running_under_its_name_before_is_ended() {
        let dir = folder("before");
        let ledger = dir.join("ledger");
        std::fs::create_dir_all(&ledger).unwrap();
        let program = dir.join("nexus-freedv");
        write_program(&program, &format!("#!/bin/sh\n{STUCK}\n"));
        let mut gone = tempo_core::process::command("true").spawn().unwrap();
        gone.wait().unwrap();
        let mut left = tempo_core::process::command(&program).spawn().unwrap();
        let record = ledger.join(format!("{}.pid", left.id()));
        std::fs::write(&record, format!("{} nexus-freedv", gone.id())).unwrap();

        let next = tempo_core::process::command(std::env::current_exe().unwrap())
            .args(["--ignored", "--exact"])
            .arg("freedv_proc::tests::unix::play_the_next_nexus")
            .env(PLAY, &dir)
            .stdout(Stdio::null())
            .status()
            .unwrap();
        assert!(next.success());
        wait_for("its end", || left.try_wait().unwrap());
        assert!(!record.exists(), "its record is still there");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
