//! While FreeDV is Phone's mode nothing but Tune goes out to the radio, and Tune goes out as it does
//! in USB: every way of keying through the real loop, read off the CAT wire.
use super::refused_key::{rigctld_on, Key};
use super::*;
use tempo_app::freedv_native::FreedvHelper;
use tempo_app::mic::{MicFeed, MicFrame, MIC, PC_MIC};
use tempo_app::remote_control::ptt_hold::PttHold;
use tempo_app::remote_control::transmit::TransmitAuthority;
use tempo_net::tci::server::{KeyKind, Mic};

type Do = fn(&mut Engine);

/// At this time of the scene in ms, this.
type Act = (f64, Do);

/// FreeDV's program, and the state it is in from the pick on.
type Program = (fn() -> crate::freedv_proc::FreedvProc, FreedvHelper);

struct Scene<'a> {
    /// Where the radio says its dial is.
    dial_hz: u64,
    /// The way of keying, pressed and let go at these times.
    road: &'a str,
    press: (f64, f64),
    acts: &'a [Act],
    program: Option<Program>,
}

/// What went out, with the time of the tick: the CAT lines, and the ticks that played audio.
struct Out {
    lines: Vec<(f64, String)>,
    audio: Vec<f64>,
}

fn is_key(line: &str) -> bool {
    line == "T 1" || line == "T 3" || line.contains("send_voice_mem")
}

impl Out {
    fn key(&self, from: f64, to: f64) -> bool {
        let mut lines = self.lines.iter();
        lines.any(|(t, l)| (from..to).contains(t) && is_key(l))
    }

    /// When the key went up, at `from` or after it.
    fn up(&self, from: f64) -> Option<f64> {
        let is_up = |l: &str| l == "T 0" || l.contains("stop_voice_mem");
        let mut lines = self.lines.iter();
        lines.find(|(t, l)| *t >= from && is_up(l)).map(|(t, _)| *t)
    }

    /// Up within three ticks of `from`, and not down again.
    fn ends_at(&self, from: f64) -> bool {
        self.up(from).is_some_and(|t| t <= from + 60.0) && !self.key(from, f64::MAX)
    }
}

fn press(e: &mut Engine, road: &str) {
    match road {
        "ptt" | "pc mic" => e.set_ptt(true),
        "page" => e.set_ptt_from_page(true, "p".into(), 1),
        "keyer" => {
            let _ = e.send_voice(vec![0.05; 24_000]);
        }
        "logger" => {
            e.broker_ptt(true);
        }
        "memory" => {
            e.request_voice_mem(1);
        }
        "tci" => {
            let _ = e.tci_key(1, KeyKind::Mic(Mic::Selected), false);
        }
        "tune" => e.set_tune(true),
        // Remote's is held by its own feed; "none" presses nothing.
        _ => {}
    }
}

fn release(e: &mut Engine, road: &str) {
    match road {
        "ptt" | "pc mic" => e.set_ptt(false),
        "page" => e.set_ptt_from_page(false, "p".into(), 2),
        "logger" => assert!(e.broker_ptt(false)),
        "memory" => e.request_voice_mem_stop(),
        "tci" => {
            e.tci_release(1);
        }
        "tune" => e.set_tune(false),
        _ => {}
    }
}

/// The scene in Phone on 20 m, until half a second after the release.
fn play(scene: &Scene) -> Out {
    let (road, (from, to)) = (scene.road, scene.press);
    let (addr, log) = rigctld_on(Key::Accepts, scene.dial_hz);
    let engine = Arc::new(Mutex::new(Engine::new("W9XYZ", "EN52", 0)));
    let origin = Instant::now();
    let (hold, feed) = (PttHold::default(), MicFeed::default());
    let presence = TransmitAuthority::default();
    {
        let mut e = engine.lock().unwrap();
        let mut s = e.settings().clone();
        s.cat_broker_ptt = true;
        s.tci_server_tx = true;
        if road == "pc mic" {
            s.pc_mic = true;
            s.pc_mic_device = "plughw:CARD=Headset,DEV=0".into();
        }
        e.apply_settings(s);
        e.set_license_class("extra");
        e.freedv_link().provide(true);
        e.set_operating_mode("phone", true);
        e.set_frequency(14.250, "20m", "USB");
        if road == "remote" {
            e.set_remote_ptt_hold(hold.clone());
            e.set_remote_mic_feed(feed.clone());
            let permit = presence.permit(origin + Duration::from_secs(600));
            assert!(e.hold_remote_presence(permit.unwrap(), origin));
        }
    }
    let mut state = loop_state();
    state.mono_origin = Some(origin);
    if let Some((start, _)) = scene.program {
        let link = engine.lock().unwrap().freedv_link();
        let tap = state.rx_tap.freedv_audio();
        state.freedv = Some(crate::freedvrx::FreedvRx::with(link, tap, start));
    }
    let mut not_yet = scene.program.map(|(_, helper)| helper);
    let mut backend = MockBackend::new();
    let mut rig = Rig::rigctld(&addr);
    let (sinks, mut ra, mut rr) = (no_sinks(), mock_reopen_audio(), mock_reopen_rig());
    let mut station = StationSinks::new();
    let mut out = Out {
        lines: vec![],
        audio: vec![],
    };
    let mut seq = 0;
    for tick in 0..=(to as u64 + 500) / 20 {
        let t = (tick * 20) as f64;
        if backend.pc_mic_open {
            backend.queue_pc_mic(vec![0.5; PC_MIC.samples(20) as usize]);
        }
        {
            let mut e = engine.lock().unwrap();
            if t == 200.0 {
                e.set_tx_enabled_by_operator(true);
            }
            for (_, act) in scene.acts.iter().filter(|(at, _)| *at == t) {
                act(&mut e);
            }
            if t == from {
                press(&mut e, road);
            }
            if t == to {
                release(&mut e, road);
            }
        }
        if road == "remote" && (from..to).contains(&t) {
            let at = origin + Duration::from_secs_f64(t / 1e3);
            if tick % 5 == 0 {
                hold.hold("10000000-0000-4000-8000-00000000000a", at);
            }
            seq += 1;
            let _ = feed.push(MicFrame {
                seq,
                media: MIC.samples(20) * seq,
                arrived: at,
                samples: vec![0.5; MIC.samples(20) as usize],
            });
        }
        let (before, played) = (log.lock().unwrap().len(), backend.played.len());
        state
            .step(
                &engine,
                &mut backend,
                &mut rig,
                &sinks,
                t,
                &mut ra,
                &mut rr,
                &mut station,
            )
            .unwrap();
        // The program's state is reached in real time, the scene's clock waits for it.
        if let Some(helper) = not_yet {
            let shown = || engine.lock().unwrap().snapshot().freedv_native.unwrap();
            if shown().selected {
                let since = Instant::now();
                while shown().helper != helper {
                    assert!(
                        since.elapsed() < Duration::from_secs(60),
                        "never {helper:?}"
                    );
                    std::thread::sleep(Duration::from_millis(5));
                }
                not_yet = None;
            }
        }
        let lines = log.lock().unwrap()[before..].to_vec();
        out.lines.extend(lines.into_iter().map(|l| (t, l)));
        if backend.played.len() != played {
            out.audio.push(t);
        }
    }
    out
}

/// ⛔ A stop, a release and a way out in the same moment as the pick, before it or after it: the key
/// goes up at once and stays up, and nothing more is played.
#[test]
fn a_stop_in_the_moment_of_the_pick_is_a_stop() {
    let let_go: Do = |e| {
        e.set_ptt(false);
        e.set_tune(false);
        e.broker_ptt(false);
    };
    let on: Do = |e| e.select_freedv(true);
    let off: Do = |e| e.select_freedv(false);
    let stop: Do = Engine::halt_tx;
    let scenes: [(&str, &[Do]); 6] = [
        ("the pick, Stop TX", &[on, stop]),
        ("Stop TX, the pick", &[stop, on]),
        ("the pick, the release", &[on, let_go]),
        ("the release, the pick", &[let_go, on]),
        ("Stop TX, the pick, off", &[stop, on, off]),
        ("the pick, off", &[on, off]),
    ];
    let mut wrong = String::new();
    for road in ["ptt", "keyer", "pc mic", "logger", "memory", "tci", "tune"] {
        for (what, steps) in scenes {
            // Tune goes on through a pick.
            if road == "tune" && what == "the pick, off" {
                continue;
            }
            let acts: Vec<Act> = steps.iter().map(|act| (1_500.0, *act)).collect();
            let out = play(&Scene {
                dial_hz: 14_250_000,
                road,
                press: (1_000.0, 2_500.0),
                acts: &acts,
                program: None,
            });
            let down = out.key(1_000.0, 1_500.0);
            let late = out.audio.iter().filter(|t| **t > 1_560.0).count();
            if !down || !out.ends_at(1_500.0) || late > 0 {
                let up = out.up(1_500.0);
                wrong +=
                    &format!("{road}, {what}: down {down}, up {up:?}, audio after it {late}\n");
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong}");
}

/// ⛔ The same on the wire whatever FreeDV's program does: no press but Tune's keys, held on while
/// FreeDV is left it does not key either, and what is on the air at the pick ends there.
#[cfg(unix)]
#[test]
fn whatever_the_program_does_only_tune_goes_out() {
    use crate::freedv_proc::{tests::answers::broken_program, FreedvProc};
    let programs: [Program; 3] = [
        (broken_program, FreedvHelper::GaveUp),
        (
            || FreedvProc::start_program("/bin/false".into(), true),
            FreedvHelper::Restarting,
        ),
        (
            || FreedvProc::start_program("/bin/cat".into(), true),
            FreedvHelper::Starting,
        ),
    ];
    let roads = [
        "ptt", "page", "pc mic", "keyer", "remote", "logger", "memory", "tci", "tune",
    ];
    let mut wrong = String::new();
    for program in programs {
        for road in roads {
            let tune = road == "tune";
            let scene = |acts: &[Act]| {
                play(&Scene {
                    dial_hz: 14_250_000,
                    road,
                    press: (1_000.0, 2_500.0),
                    acts,
                    program: Some(program),
                })
            };
            let out = scene(&[
                (600.0, |e| e.select_freedv(true)),
                (1_800.0, |e| e.request_sideband_override(Some("LSB"))),
            ]);
            let (under, after) = (out.key(0.0, 1_800.0), out.key(1_800.0, f64::MAX));
            // Remote's press is a hold renewed for as long as it lasts: it may key once out.
            if under != tune || (!tune && !out.audio.iter().all(|t| *t >= 1_800.0)) {
                wrong += &format!("{:?}, {road}: pressed, keyed {under}\n", program.1);
            }
            if after && road != "remote" {
                wrong += &format!("{:?}, {road}: keyed by the way out\n", program.1);
            }
            if (under || after) && out.up(2_500.0 - 20.0).is_none() {
                wrong += &format!("{:?}, {road}: left keyed\n", program.1);
            }
            let out = scene(&[
                (1_500.0, |e| e.select_freedv(true)),
                (2_000.0, Engine::halt_tx),
            ]);
            let end = if tune { 2_000.0 } else { 1_500.0 };
            if !out.key(0.0, 1_500.0) || !out.ends_at(end) {
                let up = out.up(end);
                wrong += &format!("{:?}, {road}: held at the pick, up {up:?}\n", program.1);
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong}");
}

/// ⛔ The radio's settings and the other locks, line for line on the wire: an evening with FreeDV in
/// it is the evening with USB in its place. A Tune, let go or stopped, then another mode and PTT. Only
/// the mode goes out once more before the Tune.
#[test]
fn a_tune_and_the_way_out_send_what_usb_sends() {
    let sets: [(&str, u64, Do); 6] = [
        ("plain", 14_250_000, |_| ()),
        ("power limits", 14_250_000, |e| {
            let mut s = e.settings().clone();
            s.max_power_phone = Some(0.4);
            s.max_power_am = Some(0.1);
            s.tune_power_pct = Some(10);
            s.keep_set_power = true;
            e.apply_settings(s);
            e.set_rf_power(0.8);
        }),
        ("a repeater", 146_940_000, |e| {
            e.repeater_tune(146.94, "minus", 600_000, 100.0).unwrap()
        }),
        ("split", 14_250_000, |e| {
            e.request_operator_split(Some(14.255)).unwrap()
        }),
        ("VFO B pressed", 14_250_000, |e| e.request_vfo(true)),
        ("outside the license", 14_160_000, |e| {
            e.set_license_class("general");
            e.set_frequency(14.160, "20m", "USB");
        }),
    ];
    let ways: [(&str, Do, Do); 3] = [
        (
            "let go, then LSB",
            |e| e.set_tune(false),
            |e| e.request_sideband_override(Some("LSB")),
        ),
        ("Stop TX, then AM", Engine::halt_tx, |e| {
            e.request_sideband_override(Some("AM"))
        }),
        ("Stop TX, then automatic", Engine::halt_tx, |e| {
            e.request_sideband_override(None)
        }),
    ];
    let mut wrong = String::new();
    let (mut tuned, mut spoke) = (0, 0);
    for (set_name, dial_hz, set) in sets {
        for (way_name, end, way) in ways {
            let evening = |pick: Do| {
                play(&Scene {
                    dial_hz,
                    road: "none",
                    press: (4_200.0, 4_200.0),
                    acts: &[
                        (400.0, set),
                        (1_000.0, pick),
                        (1_800.0, |e| e.set_tune(true)),
                        (2_600.0, end),
                        (3_000.0, way),
                        (3_100.0, |e| e.set_tx_enabled_by_operator(true)),
                        (3_600.0, |e| e.set_ptt(true)),
                        (4_200.0, |e| e.set_ptt(false)),
                    ],
                    program: None,
                })
            };
            // Phone entered again first: on an FM channel a pick of USB is then taken. RADEV2 lets go of
            // a split, so in USB the operator does.
            let usb = evening(|e| {
                e.set_operating_mode("phone", false);
                e.request_sideband_override(Some("USB"));
                if e.split_tx_mhz().is_some() {
                    e.request_operator_split(None).unwrap();
                }
            });
            let fdv = evening(|e| {
                e.set_operating_mode("phone", false);
                e.select_freedv(true);
            });
            // What it sets; what it asks the radio begins with a small letter. In a build that sends
            // RADEV2 the radio is in its data mode, and with a changed mode the dial goes out again: the
            // same one, and the only thing that may be sent more often than in USB.
            let data = fdv.lines.iter().any(|(_, l)| l.starts_with("M PKTUSB"));
            let dial = format!("F {dial_hz}");
            let sent = |out: &Out| -> Vec<String> {
                let is_set = |l: &str| !l.starts_with(|c: char| c.is_ascii_lowercase());
                let lines = out.lines.iter();
                let lines = lines.filter(|(t, l)| *t >= 400.0 && is_set(l));
                lines
                    .filter(|(_, l)| !(data && *l == dial))
                    .map(|(t, l)| format!("{}@{t}", l.replace("M PKTUSB", "M USB")))
                    .collect()
            };
            let (a, mut b) = (sent(&usb), sent(&fdv));
            let tune = fdv.key(1_800.0, 2_600.0);
            // ⛔ THE MODE BEFORE A TUNE, the one exception: RADEV2 writes the mode it is in again, once, on
            // the Tune's own tick and before its key, for a hand may have moved it since it was read.
            if data && tune {
                let is_mode = |l: &String| l.starts_with("M ");
                let word = |l: &String| l.split('@').next().unwrap().to_string();
                let key = b.iter().position(|l| l == "T 1@1800").expect("its key");
                let at = b[..key].iter().rposition(is_mode).expect("its mode");
                let (again, last) = (&b[at], b[..at].iter().rfind(|l| is_mode(l)));
                if again.ends_with("@1800") && last.map(word) == Some(word(again)) {
                    b.remove(at);
                } else {
                    wrong += &format!("{set_name}, {way_name}: no mode before the Tune\n");
                }
            }
            if a != b {
                wrong += &format!("{set_name}, {way_name}:\n  USB {a:?}\n  FreeDV {b:?}\n");
            }
            tuned += u32::from(tune);
            spoke += u32::from(fdv.key(3_600.0, 4_200.0));
            if tune && fdv.up(2_600.0).is_none_or(|t| t > 2_660.0) {
                wrong += &format!("{set_name}, {way_name}: Tune did not end at once\n");
            }
        }
    }
    assert!(tuned >= 6 && spoke >= 6, "it keys: {tuned}, {spoke} of 18");
    assert!(wrong.is_empty(), "{wrong}");
}
