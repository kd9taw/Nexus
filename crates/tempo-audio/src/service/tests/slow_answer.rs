//! In which period does the answer to a JT65, Q65 or FST4 message go out, and when is that period
//! decoded?
//!
//! One contact, on the real `RadioLoop::step` with the real decoders: W9XYZ (this station, even
//! periods) answers K1ABC's CQ with its grid; K1ABC's report comes in the next period and his RR73
//! in the one after our next over. The question is which over carries the R-report: the next one,
//! as in FT8 and in WSJT-X, or one own turn later, as it was while these modes were decoded only
//! once the period had ended (the loop keys at the boundary and never waits for a decode).
//!
//! WSJT-X 3.0.2 decodes such a period once, at a fixed count of its half-symbol steps before the
//! end (`fixStop()`, `widgets/mainwindow.cpp:2183-2242`, compared at `:2379`).
//!
//! The clock is stepped 20 ms at a time and the audio arrives as it is played. The test holds the
//! decode worker (`HeldWorker`), so it says how long a decode takes on the loop's clock, whatever
//! this computer and the other tests are doing. What went out is read twice: the message the loop
//! names on the air, and what K1ABC's decoder finds, on his clock: the audio where it was in the
//! period, up to the moment he decodes. An over that starts late and is sent from its beginning is
//! not found there.

use super::ft_midover::HeldWorker;
use super::ft_window::a_decode_holding_the_modem;
use super::*;
use tempo_core::modes::ModeKind;

const CQ: &str = "CQ K1ABC FN42";
const REPORT: &str = "W9XYZ K1ABC -24";
const RR73: &str = "W9XYZ K1ABC RR73";
/// Another station, calling in both of K1ABC's periods.
const OTHER: &str = "CQ N1AA FN42";
const TX1: &str = "K1ABC W9XYZ EN37";
const R_REPORT: &str = "K1ABC W9XYZ R";
const BYE: &str = "K1ABC W9XYZ 73";
const STEP_MS: f64 = 20.0;

/// One mode of the question, and WSJT-X's step count for its full decode (`m_hsymStop`).
#[derive(Clone, Copy)]
struct Case {
    name: &'static str,
    tier: Tier,
    kind: ModeKind,
    dial: (f64, &'static str),
    steps: f64,
    /// "Decode after EME delay" on.
    eme_delay: bool,
}

const FT8: Case = Case {
    name: "FT8",
    tier: Tier::Ft8,
    kind: ModeKind::Ft8,
    dial: (14.074, "20m"),
    steps: 50.0,
    eme_delay: false,
};
const JT65B: Case = Case {
    name: "JT65B 144 MHz",
    tier: Tier::Jt65,
    kind: ModeKind::Jt65 { submode: 1 },
    dial: (144.120, "2m"),
    steps: 174.0,
    eme_delay: false,
};
const JT65A: Case = Case {
    name: "JT65A 14 MHz",
    tier: Tier::Jt65,
    kind: ModeKind::Jt65 { submode: 0 },
    dial: (14.076, "20m"),
    steps: 174.0,
    eme_delay: false,
};
const Q65_60A: Case = Case {
    name: "Q65-60A 50 MHz",
    tier: Tier::Q65,
    kind: ModeKind::Q65 {
        period_s: 60,
        submode: 0,
    },
    dial: (50.275, "6m"),
    steps: 196.0,
    eme_delay: false,
};
const Q65_30A: Case = Case {
    name: "Q65-30A 50 MHz",
    tier: Tier::Q65,
    kind: ModeKind::Q65 {
        period_s: 30,
        submode: 0,
    },
    dial: (50.275, "6m"),
    steps: 96.0,
    eme_delay: false,
};
const Q65_15A: Case = Case {
    name: "Q65-15A 50 MHz",
    tier: Tier::Q65,
    kind: ModeKind::Q65 {
        period_s: 15,
        submode: 0,
    },
    dial: (50.275, "6m"),
    steps: 48.0,
    eme_delay: false,
};
const FST4_60: Case = Case {
    name: "FST4-60 1.8 MHz",
    tier: Tier::Fst4,
    kind: ModeKind::Fst4 {
        period_s: 60,
        wspr: false,
    },
    dial: (1.839, "160m"),
    steps: 187.0,
    eme_delay: false,
};
/// The same with "Decode after EME delay" on (`widgets/mainwindow.cpp:2198`, `:2204`, v3.0.2).
const JT65B_EME: Case = Case {
    name: "JT65B after EME delay",
    steps: 179.0,
    eme_delay: true,
    ..JT65B
};
const Q65_30A_EME: Case = Case {
    name: "Q65-30A after EME delay",
    steps: 100.0,
    eme_delay: true,
    ..Q65_30A
};
const Q65_60A_EME: Case = Case {
    name: "Q65-60A after EME delay",
    eme_delay: true,
    ..Q65_60A
};
const Q65_15A_EME: Case = Case {
    name: "Q65-15A after EME delay",
    eme_delay: true,
    ..Q65_15A
};

/// What a scene changes from the plain contact.
struct Scene {
    /// K1ABC is not heard again after his CQ.
    silent: bool,
    /// How late K1ABC's signal starts, in seconds.
    late_s: f64,
    /// How long a full decode takes on the loop's clock, in ms.
    decode_ms: f64,
    /// What the operator does, and how far into the scene (ms), in that order.
    operator: Vec<(f64, Press)>,
}

type Press = fn(&mut Engine);

const PLAIN: Scene = Scene {
    silent: false,
    late_s: 0.0,
    decode_ms: 0.0,
    operator: Vec::new(),
};

/// An over that went out: the period it keyed in (0 = our first), how far into it, how far into it
/// PTT dropped, the message the loop named, and what K1ABC reads.
#[derive(Debug)]
struct Over {
    period: u64,
    into_ms: f64,
    off_ms: f64,
    named: Option<String>,
    heard: Vec<String>,
}

/// What came of a contact.
struct Seen {
    overs: Vec<Over>,
    /// Each full decode: the period it was begun in, and how far into it.
    decodes: Vec<(u64, f64)>,
    /// The receive lines written to ALL.TXT.
    all_txt: Vec<String>,
    /// The messages of the Decode datagrams a logger got.
    udp: Vec<String>,
    /// N1AA's spots waiting for PSK Reporter.
    spots: usize,
    /// Contacts written to the log.
    logged: u32,
    /// How often the rest of an over on the air was replaced by another message.
    switched: usize,
}

/// One period of `kind` as the sound card hands it over: Gaussian noise (twelve uniform draws) and
/// each `(message, audio Hz)` in it, `late_s` late and 10 dB below the noise in 2500 Hz: every one
/// of these modes decodes it at once.
fn period_of(kind: ModeKind, signals: &[(&str, f32)], late_s: f64) -> Vec<f32> {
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
    for (msg, f0) in signals {
        let wave = mode.gen_wave(&mode.encode(msg), 12_000.0, *f0);
        let a = NOISE * (2.0 * 2500.0 / 6000.0 * 10f32.powf(-10.0 / 10.0)).sqrt();
        for (o, w) in out.iter_mut().skip((late_s * 12_000.0) as usize).zip(&wave) {
            *o += a * w;
        }
    }
    out
}

/// What K1ABC reads of an over whose audio began `into_ms` into the period: the audio at its place
/// on his clock, up to WSJT-X's decode moment, at about the level of [`period_of`]'s in the noise a
/// receiver adds: JT65's decoder finds nothing in audio with none, and in a very strong JT65B signal
/// it finds a second, false message beside the right one.
fn read_back(case: Case, into_ms: f64, played: &[f32]) -> Vec<String> {
    let mut heard = period_of(case.kind, &[], 0.0);
    let begins = (into_ms * 12.0) as usize;
    for (h, p) in heard.iter_mut().skip(begins).zip(played) {
        *h += 0.009 * p;
    }
    heard.truncate(case.steps as usize * 3456);
    wsjt_messages_played(case.kind, &heard)
}

/// Run the contact for five periods.
fn contact(case: Case, scene: Scene) -> Seen {
    let engine = Arc::new(Mutex::new(Engine::new("W9XYZ", "EN37", 0)));
    let period_ms = {
        let mut e = engine.lock().unwrap();
        let mut st = e.settings().clone();
        st.ft8_decoder = tempo_app::settings::DecoderStyle::Standard;
        st.write_all_txt = true;
        st.eme_delay = case.eme_delay;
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
    let logged_before = {
        let mut e = engine.lock().unwrap();
        assert_eq!(
            e.ingest(&period_of(case.kind, &[(CQ, 1500.0)], 0.0), slot0),
            1,
            "premise: K1ABC's CQ decoded"
        );
        e.call_station_ctx("K1ABC", Some("FN42"), Some(CQ), Some(-10), None)
            .expect("premise: K1ABC called");
        let _ = e.take_immediate_tx();
        let _ = e.take_all_txt_pending();
        let snap = e.snapshot();
        assert_eq!(
            snap.qso.and_then(|q| q.tx_now).as_deref(),
            Some(TX1),
            "premise: our grid is next"
        );
        snap.logged_tick
    };

    let logger = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
    logger.set_nonblocking(true).unwrap();
    let server =
        WsjtxServer::new("127.0.0.1:0".parse().unwrap(), logger.local_addr().unwrap()).unwrap();
    let psk = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
    let reporter = PskReporter::with_target(&psk.local_addr().unwrap().to_string());
    let sinks = Sinks {
        wsjtx: Some(&server),
        psk: Some(&reporter),
    };
    let (mut ra, mut rr) = (mock_reopen_audio(), mock_reopen_rig());
    let mut backend = MockBackend::new();
    let mut rig = Rig::vox();
    let mut state = loop_state();
    let worker = HeldWorker::install(&mut state);
    let mut station = StationSinks::new();
    station.last_psk_flush = t0;
    let said = [REPORT, RR73].map(|msg| {
        let both = [(OTHER, 2200.0), (msg, 1500.0)];
        let heard = if scene.silent { &both[..1] } else { &both };
        period_of(case.kind, heard, scene.late_s)
    });
    println!("== {}", case.name);

    let (mut overs, mut decodes) = (Vec::<(Over, usize)>::new(), Vec::new());
    let mut udp = Vec::new();
    let (mut fed, mut keyed, mut running) = (0, false, None);
    let mut operator = scene.operator.into_iter().peekable();
    for i in 0..(5.0 * period_ms / STEP_MS) as usize {
        let ms = i as f64 * STEP_MS;
        let (period, into) = ((ms / period_ms) as u64, ms % period_ms);
        if period % 2 == 1 {
            // K1ABC's period, as it arrives.
            let audio = &said[period as usize / 2];
            let n = ((into * 12.0) as usize).min(len);
            if into == 0.0 {
                fed = 0;
            }
            backend.queue_capture(audio[fed..n].to_vec());
            fed = n;
        } else if fed != 0 {
            // The last step of his period.
            backend.queue_capture(said[period as usize / 2 - 1][fed..].to_vec());
            fed = 0;
        }
        while let Some((_, press)) = operator.next_if(|&(at, _)| ms >= at) {
            press(&mut engine.lock().unwrap());
        }
        if running.as_ref().is_some_and(|&(done, _)| ms >= done) {
            worker.land(running.take().unwrap().1);
        }
        // A decode still running holds the modem: over the first second of our period no tick may
        // wait for it, the loop would stand still.
        let modem = (running.is_some() && period == 2 && into < 1_000.0)
            .then(|| a_decode_holding_the_modem(Duration::from_secs(20)));
        let played = backend.played.len();
        state
            .step(
                &engine,
                &mut backend,
                &mut rig,
                &sinks,
                t0 + ms,
                &mut ra,
                &mut rr,
                &mut station,
            )
            .unwrap();
        let ended = std::time::Instant::now();
        if let Some((go, holder)) = modem {
            let _ = go.send(());
            assert!(
                ended < holder.join().unwrap(),
                "{}: the loop waited for the decode, {into} ms into our period",
                case.name
            );
        }
        if let Some(result) = worker.try_decode() {
            if result.pass() == DecodePass::Boundary {
                println!("  period {period} +{:.2} s: the full decode", into / 1000.0);
                decodes.push((period, into));
                running = Some((ms + scene.decode_ms, result));
            } else {
                running = Some((ms, result));
            }
        }
        if rig.keyed && !keyed {
            let named = engine.lock().unwrap().snapshot().tx_on_air;
            println!("  period {period} +{:.2} s: keyed {named:?}", into / 1000.0);
            overs.push((
                Over {
                    period,
                    into_ms: into,
                    off_ms: f64::NAN,
                    named,
                    heard: Vec::new(),
                },
                played,
            ));
        }
        if keyed && !rig.keyed {
            let over = &mut overs.last_mut().unwrap().0;
            over.off_ms = ms - over.period as f64 * period_ms;
        }
        keyed = rig.keyed;
        let mut buf = [0u8; 4096];
        while let Ok(n) = recv_sink(&logger, &server, &mut buf) {
            if let Some(tempo_net::wsjtx::Inbound::Decode { message, .. }) =
                tempo_net::wsjtx::parse_inbound(&buf[..n])
            {
                udp.push(message);
            }
        }
    }
    assert_eq!(
        state.dropped_decodes, 0,
        "{}: a period was dropped",
        case.name
    );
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
            o.heard = read_back(case, o.into_ms, &backend.played[from..to]);
            o
        })
        .collect();
    let mut e = engine.lock().unwrap();
    let all_txt: Vec<String> = e
        .take_all_txt_pending()
        .into_iter()
        .filter(|l| l.contains(" Rx "))
        .collect();
    println!("  {overs:?}\n  {all_txt:?}\n  {udp:?}");
    Seen {
        overs,
        decodes,
        all_txt,
        udp,
        spots: station
            .psk_spots
            .iter()
            .filter(|s| s.call == "N1AA")
            .count(),
        logged: e.snapshot().logged_tick - logged_before,
        switched: backend.retunes,
    }
}

/// The over keyed in `period`: how far into it, and its message as K1ABC reads it.
fn sent_in(seen: &Seen, period: u64) -> (f64, &str) {
    let overs = &seen.overs;
    let mut found = overs.iter().filter(|o| o.period == period);
    let over = found.next().unwrap_or_else(|| {
        panic!("no over in period {period}: {overs:?}");
    });
    assert!(found.next().is_none(), "one over a period: {overs:?}");
    assert_eq!(over.heard.len(), 1, "K1ABC reads one message: {over:?}");
    assert_eq!(over.named.as_ref(), over.heard.first(), "named as sent");
    (over.into_ms, &over.heard[0])
}

/// ⭐ The report heard in period 1 is answered in period 2 and the contact ends in period 4, every
/// over on its boundary. Each of K1ABC's periods is decoded once, at WSJT-X's moment, and what it
/// held is written, sent to loggers and spotted once; the contact is logged once.
fn answers_in_the_next_period(case: Case, scene: Scene) {
    let seen = contact(case, scene);
    assert_eq!(
        sent_in(&seen, 0),
        (0.0, TX1),
        "premise: our grid went out first"
    );
    let (at, next) = sent_in(&seen, 2);
    assert!(
        next.starts_with(R_REPORT),
        "{}: the over after K1ABC's report was {next:?}, not the R-report",
        case.name
    );
    assert_eq!(at, 0.0, "{}: keyed late", case.name);
    assert_eq!(sent_in(&seen, 4), (0.0, BYE), "{}", case.name);

    let at = (case.steps * 288.0 / STEP_MS).ceil() * STEP_MS;
    assert_eq!(
        seen.decodes,
        [(1, at), (3, at)],
        "{}: one decode a period, at WSJT-X's step {}",
        case.name,
        case.steps
    );
    for (said, times) in [(REPORT, 1), (RR73, 1), (OTHER, 2)] {
        let lines = seen.all_txt.iter().filter(|l| l.ends_with(said)).count();
        assert_eq!(
            lines, times,
            "{}: ALL.TXT, {said}: {:?}",
            case.name, seen.all_txt
        );
        let sent = seen.udp.iter().filter(|m| m.trim() == said).count();
        assert_eq!(
            sent, times,
            "{}: to loggers, {said}: {:?}",
            case.name, seen.udp
        );
    }
    // PSK Reporter hears of a station once in five minutes, above 49 MHz of every decode.
    let spots = if case.dial.0 > 49.0 { 2 } else { 1 };
    assert_eq!(seen.spots, spots, "{}: N1AA's spots", case.name);
    assert_eq!(seen.logged, 1, "{}: contacts logged", case.name);
}

#[test]
fn control_ft8_answers_in_the_next_period() {
    answers_in_the_next_period(FT8, PLAIN);
}

#[test]
fn jt65b_answers_in_the_next_period() {
    answers_in_the_next_period(JT65B, PLAIN);
}

#[test]
fn jt65a_on_14_mhz_answers_in_the_next_period() {
    answers_in_the_next_period(JT65A, PLAIN);
}

#[test]
fn q65_60a_answers_in_the_next_period() {
    answers_in_the_next_period(Q65_60A, PLAIN);
}

#[test]
fn q65_30a_answers_in_the_next_period() {
    answers_in_the_next_period(Q65_30A, PLAIN);
}

#[test]
fn fst4_60_answers_in_the_next_period() {
    answers_in_the_next_period(FST4_60, PLAIN);
}

/// A station whose clock is a second behind is heard whole before the decode, and answered in the
/// next period too.
#[test]
fn a_station_a_second_late_is_answered_in_the_next_period() {
    for case in [JT65B, Q65_60A, Q65_30A, FST4_60] {
        answers_in_the_next_period(
            case,
            Scene {
                late_s: 1.0,
                ..PLAIN
            },
        );
    }
}

/// ⭐ "Decode after EME delay": K1ABC comes off the Moon, 2.5 s late, and is answered in the next
/// period, every over on its boundary; so is he when he is on the ground.
#[test]
fn an_echo_is_answered_in_the_next_period_with_the_eme_delay_on() {
    let _one = crate::one_modem_holder();
    for (case, late_s) in [
        (JT65B_EME, 2.5),
        (Q65_15A_EME, 2.5),
        (Q65_30A_EME, 2.5),
        (Q65_30A_EME, 0.0),
        (Q65_60A_EME, 2.5),
    ] {
        answers_in_the_next_period(case, Scene { late_s, ..PLAIN });
    }
    // The control: off, Q65 never reads him, and our grid is all that goes out.
    let seen = contact(
        Q65_60A,
        Scene {
            late_s: 2.5,
            ..PLAIN
        },
    );
    assert_eq!(seen.all_txt.len(), 0, "{:?}", seen.all_txt);
    assert!(seen.overs.iter().all(|o| o.heard == [TX1]), "the grid");
}

/// "Decode after EME delay" switched in the middle of K1ABC's 30 s, before the earlier moment
/// (27.6 s), between the two, and after the later one (28.8 s): the period is decoded once, and what
/// it held is written and handed on once.
#[test]
fn switching_the_eme_delay_in_a_period_loses_and_doubles_no_decode() {
    let _one = crate::one_modem_holder();
    let on: Press = |e| switch_eme_delay(e, true);
    let off: Press = |e| switch_eme_delay(e, false);
    for (case, press) in [(Q65_30A, on), (Q65_30A_EME, off)] {
        for at in [27_000.0, 28_200.0, 29_500.0] {
            let seen = contact(
                case,
                Scene {
                    operator: vec![(30_000.0 + at, press)],
                    ..PLAIN
                },
            );
            let what = format!("{}, switched at {at} ms: {:?}", case.name, seen.decodes);
            let periods: Vec<u64> = seen.decodes.iter().map(|d| d.0).collect();
            assert_eq!(periods, [1, 3], "{what}");
            for (lines, whose) in [(&seen.all_txt, "ALL.TXT"), (&seen.udp, "to loggers")] {
                let of = |said: &str| lines.iter().filter(|l| l.trim().ends_with(said)).count();
                assert_eq!((of(REPORT), of(OTHER)), (1, 2), "{what}: {whose} {lines:?}");
            }
        }
    }
}

/// A Settings save that changes "Decode after EME delay" and nothing else.
fn switch_eme_delay(e: &mut Engine, on: bool) {
    let mut st = e.settings().clone();
    st.eme_delay = on;
    e.apply_settings(st);
}

/// ⭐ A SLOW COMPUTER'S OVER STARTS ON THE BOUNDARY. The decode begun at WSJT-X's moment runs on two
/// seconds into our period and holds the modem, which building one of these overs needs: the over
/// was built before the decode began, keys at once and is the grid again, as every such over was
/// before; the decode then keys nothing and the R-report goes out in our next turn.
#[test]
fn a_decode_still_running_at_the_boundary_does_not_delay_the_over() {
    let _one = crate::one_modem_holder();
    for case in [JT65B, Q65_30A, FST4_60, JT65B_EME, Q65_30A_EME] {
        let period_ms = case.kind.slot_secs() as f64 * 1000.0;
        let seen = contact(
            case,
            Scene {
                decode_ms: period_ms - case.steps * 288.0 + 2_000.0,
                // Another audio frequency, early in K1ABC's period: not the over keyed last,
                // which is kept.
                operator: vec![(period_ms + 1_000.0, |e| {
                    e.set_tx_offset(1_600.0);
                })],
                ..PLAIN
            },
        );
        assert_eq!(sent_in(&seen, 2), (0.0, TX1), "{}", case.name);
        let (at, next) = sent_in(&seen, 4);
        assert!(
            at == 0.0 && next.starts_with(R_REPORT),
            "{}: {at} {next}",
            case.name
        );
        assert_eq!(seen.decodes.len(), 2, "{}: one decode a period", case.name);
    }
}

const FREQUENCY: Press = |e| {
    e.set_tx_offset(1_600.0);
};
const CALL_CQ: Press = |e| {
    e.start_cq(None).unwrap();
};
const STOP_TX: Press = |e| {
    e.stop_tx_handle().press();
    e.halt_tx();
};

/// `case` on a computer whose decode runs `late_ms` into our period, the operator pressing `press`
/// half a second after it began, and `then` so many ms into our period.
fn changed_during_a_long_decode(
    case: Case,
    late_ms: f64,
    press: Press,
    then: Option<(f64, Press)>,
) -> Seen {
    let period_ms = case.kind.slot_secs() as f64 * 1000.0;
    let moment = case.steps * 288.0;
    contact(
        case,
        Scene {
            decode_ms: period_ms - moment + late_ms,
            operator: std::iter::once((period_ms + moment + 500.0, press))
                .chain(then.map(|(at, t)| (2.0 * period_ms + at, t)))
                .collect(),
            ..PLAIN
        },
    )
}

/// The late over of such a scene: keyed as the decode ended, `late_ms` into our period, read by
/// K1ABC as the R-report, and off at the same second as an over that began on time.
fn went_out_late_and_is_read(case: Case, seen: &Seen, late_ms: f64) {
    let (at, next) = sent_in(seen, 2);
    assert!(
        (late_ms..late_ms + 100.0).contains(&at) && next.starts_with(R_REPORT),
        "{} {late_ms} ms late: {at} {next}",
        case.name
    );
    let off = |period| {
        seen.overs
            .iter()
            .find(|o| o.period == period)
            .unwrap()
            .off_ms
    };
    assert_eq!(
        off(2),
        off(0),
        "{} {late_ms} ms late: not off with an over that began on time",
        case.name
    );
}

/// Whether this is a process of its own for the test `name` of this file. In the suite's process it
/// runs the test there, alone, and says no.
///
/// ⚠️ For a test that reads when an over ENDS. The modem is the whole process's: a decode of another
/// test can hold it in the tick that builds our over, and that wait passes in real time while this
/// file's clock stands still. The over is then keyed on time by the one clock and seconds late by the
/// other, and what the period has left caps it: at 5.3 s of waiting a Q65-30 over ended 1.28 s
/// early. On one clock, as on the air, a late key ends when an over on time does.
fn in_a_process_of_its_own(name: &str) -> bool {
    const CHILD: &str = "NEXUS_TEST_SLOW_ANSWER_ALONE";
    if std::env::var_os(CHILD).is_some() {
        return true;
    }
    let me = format!(
        "{}::{name}",
        module_path!().split_once("::").map_or("", |(_, rest)| rest)
    );
    let out = tempo_core::process::command(std::env::current_exe().expect("test binary"))
        .args([me.as_str(), "--exact", "--test-threads=1"])
        .env(CHILD, "1")
        .output()
        .expect("run the child");
    let shown = format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(out.status.success(), "the child failed:\n{shown}");
    assert!(
        shown.contains("1 passed"),
        "control: the child passed no test, so it proved nothing:\n{shown}"
    );
    false
}

/// ⭐ An over the operator changed while the decode ran (another audio frequency, or Call CQ) is not
/// built, and cannot be until the decode lets go of the modem: it keys then, once, with what the
/// decode found, and the loop stands still at no time. It is sent without the part that has gone
/// by, as a late start in WSJT-X, so K1ABC reads it, and it ends when it would have ended on time.
/// Sent whole from its beginning, no decoder found it.
#[test]
fn an_over_changed_during_a_decode_that_outlasts_the_period_goes_out_late_and_is_read() {
    if !in_a_process_of_its_own(
        "an_over_changed_during_a_decode_that_outlasts_the_period_goes_out_late_and_is_read",
    ) {
        return;
    }
    for (case, late_ms, press) in [
        (Q65_15A, 500.0, FREQUENCY),
        (Q65_15A, 4_000.0, FREQUENCY),
        (Q65_30A, 2_000.0, FREQUENCY),
        (Q65_30A, 2_000.0, CALL_CQ),
        (Q65_30A, 11_000.0, FREQUENCY),
        (Q65_60A, 4_000.0, FREQUENCY),
        (Q65_60A, 10_000.0, FREQUENCY),
        (FST4_60, 2_000.0, FREQUENCY),
        (FST4_60, 13_000.0, FREQUENCY),
        (JT65B, 10_000.0, FREQUENCY),
        (JT65B, 20_000.0, FREQUENCY),
        (Q65_30A_EME, 2_000.0, FREQUENCY),
        (JT65B_EME, 10_000.0, FREQUENCY),
    ] {
        let seen = changed_during_a_long_decode(case, late_ms, press, None);
        went_out_late_and_is_read(case, &seen, late_ms);
        assert_eq!(sent_in(&seen, 4).0, 0.0, "{}: the next turn", case.name);
    }
}

/// ⭐ WSJT-X keys no over past three quarters of its period. A decode that ends just before leaves
/// the over its last seconds; one that ends on it or later, or outlasts our whole period, leaves
/// none, and our next turn is on time with the same message.
#[test]
fn a_decode_that_ends_past_the_latest_start_keys_nothing_until_the_next_turn() {
    let _one = crate::one_modem_holder();
    for (case, late_ms, keys) in [
        (Q65_30A, 22_460.0, true),
        (Q65_30A, 22_480.0, false),
        (Q65_30A, 27_000.0, false),
        (Q65_15A, 15_500.0, false),
    ] {
        let what = format!("{}: the decode ends {late_ms} ms in", case.name);
        let seen = changed_during_a_long_decode(case, late_ms, FREQUENCY, None);
        let ours: Vec<f64> = seen
            .overs
            .iter()
            .filter(|o| o.period == 2)
            .map(|o| o.into_ms)
            .collect();
        let expected: &[f64] = if keys { &[22_480.0] } else { &[] };
        assert_eq!(ours, expected, "{what}");
        assert!(
            seen.overs.iter().all(|o| matches!(o.period, 0 | 2 | 4)),
            "{what}: an over in K1ABC's period: {:?}",
            seen.overs
        );
        let (at, next) = sent_in(&seen, 4);
        assert!(
            at == 0.0 && (keys || next.starts_with(R_REPORT)),
            "{what}: the next turn: {at} {next}"
        );
    }
}

/// ⛔ Stop TX around the tick on which the decode ends (2.02 s into our period): one tick before it
/// and on it nothing keys; one tick after it, and in the middle of the late over, the radio is off
/// on the tick of the press and nothing more goes out.
#[test]
fn a_stop_around_the_end_of_the_decode_stops_the_late_over() {
    let _one = crate::one_modem_holder();
    for (at, keyed) in [
        (2_000.0, false),
        (2_020.0, false),
        (2_040.0, true),
        (9_000.0, true),
    ] {
        let seen = changed_during_a_long_decode(Q65_30A, 2_000.0, FREQUENCY, Some((at, STOP_TX)));
        let late: Vec<(u64, f64, f64)> = seen
            .overs
            .iter()
            .skip(1)
            .map(|o| (o.period, o.into_ms, o.off_ms))
            .collect();
        let expected: &[(u64, f64, f64)] = if keyed { &[(2, 2_020.0, at)] } else { &[] };
        assert_eq!(late, expected, "Stop TX {at} ms into our period");
    }
}

/// A late over on the air is not touched by what the operator changes during it, as every over of
/// these modes: K1ABC reads it, it ends when it would have, and the change is in our next turn.
#[test]
fn a_change_during_the_late_over_waits_for_the_next_turn() {
    if !in_a_process_of_its_own("a_change_during_the_late_over_waits_for_the_next_turn") {
        return;
    }
    let tx_button: Press = |e| e.override_next_tx("K1ABC", Some("FN42"), "K1ABC W9XYZ RR73");
    let other_frequency: Press = |e| e.set_tx_offset(1_700.0);
    for press in [other_frequency, CALL_CQ, tx_button] {
        let seen =
            changed_during_a_long_decode(Q65_30A, 2_000.0, FREQUENCY, Some((9_000.0, press)));
        went_out_late_and_is_read(Q65_30A, &seen, 2_000.0);
        assert_eq!(seen.switched, 0, "the over on the air was changed");
        assert_eq!(sent_in(&seen, 4).0, 0.0, "the next turn");
    }
}

/// ⛔ Stop TX, TX Off or a license class that does not cover the frequency while such an over waits
/// for the decode: it never keys.
#[test]
fn a_stop_while_an_over_waits_for_the_decode_keys_nothing() {
    let _one = crate::one_modem_holder();
    let tx_off: Press = |e| e.set_tx_enabled(false);
    let license: Press = |e| {
        e.set_license_class("technician");
    };
    for (what, case, then) in [
        ("Stop TX", Q65_30A, STOP_TX),
        ("TX Off", Q65_30A, tx_off),
        ("the license check", JT65A, license),
    ] {
        let seen = changed_during_a_long_decode(case, 2_000.0, FREQUENCY, Some((1_000.0, then)));
        let periods: Vec<u64> = seen.overs.iter().map(|o| o.period).collect();
        assert_eq!(periods, [0], "{what}: an over went out");
    }
}

/// ⛔ The watchdog runs out while such an over waits for the decode, and the decode brings nothing
/// new in the contact (an answer restarts the watchdog, as in every mode): the over never keys, and
/// TX is off. Half a minute into its time the over keys.
#[test]
fn the_watchdog_still_stops_an_over_that_waited_for_the_decode() {
    let _one = crate::one_modem_holder();
    let half_a_minute: Press = |e| e.age_tx_watchdog_for_test(30);
    let run_out: Press = |e| e.age_tx_watchdog_for_test(24 * 3600);
    for (press, periods) in [(half_a_minute, &[0, 2, 4][..]), (run_out, &[0])] {
        let period_ms = 30_000.0;
        let moment = Q65_30A.steps * 288.0;
        let seen = contact(
            Q65_30A,
            Scene {
                silent: true,
                decode_ms: period_ms - moment + 2_000.0,
                operator: vec![
                    (period_ms + moment + 500.0, FREQUENCY),
                    (2.0 * period_ms + 1_000.0, press),
                ],
                ..PLAIN
            },
        );
        let keyed: Vec<u64> = seen.overs.iter().map(|o| o.period).collect();
        assert_eq!(keyed, periods);
        assert!(
            seen.overs.iter().all(|o| o.heard == [TX1]),
            "the grid again"
        );
    }
}

/// WSJT-X's table for every period of the three modes, and no such decode in any other: the
/// beacons, JS8, Tempo and the FT modes keep the moments they have.
#[test]
fn the_moments_are_wsjtx_s_and_no_other_mode_has_one() {
    let steps = |tier, period_s: u16| slow_full_pass_steps(tier, f64::from(period_s), false);
    let eme = |tier, period_s: u16| slow_full_pass_steps(tier, f64::from(period_s), true);
    // `widgets/mainwindow.cpp:2197`, `:2200-2208`, `:2230`, v3.0.2.
    assert_eq!(steps(Tier::Jt65, 60), Some(174));
    let q65 = ModeKind::Q65_PERIODS.map(|p| steps(Tier::Q65, p).unwrap());
    assert_eq!(q65, [48, 96, 196, 408, 1030]);
    let fst4 = ModeKind::FST4_PERIODS.map(|p| steps(Tier::Fst4, p).unwrap());
    assert_eq!(fst4, [39, 85, 187, 387, 1003, 3107, 6232]);
    // With "Decode after EME delay" (`:2198`, `:2204`), offered for JT65 and Q65 alone.
    assert_eq!(eme(Tier::Jt65, 60), Some(179));
    let q65 = ModeKind::Q65_PERIODS.map(|p| eme(Tier::Q65, p).unwrap());
    assert_eq!(q65, [48, 100, 196, 408, 1030]);
    let same = ModeKind::FST4_PERIODS.map(|p| eme(Tier::Fst4, p).unwrap());
    assert_eq!(same, fst4);
    for tier in Tier::ALL {
        if !matches!(tier, Tier::Jt65 | Tier::Q65 | Tier::Fst4) {
            for period_s in 1..=1800 {
                assert_eq!(steps(tier, period_s), None, "{tier:?} {period_s} s");
                assert_eq!(eme(tier, period_s), None, "{tier:?} {period_s} s");
            }
        }
    }
}
