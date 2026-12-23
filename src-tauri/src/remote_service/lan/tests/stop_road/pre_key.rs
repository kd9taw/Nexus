//! A Stop on the road while an over is being keyed, on the roadside the road tests use: the shack's
//! real channel, command lane, Stop road and engine over loopback, and the radio loop's own key for
//! a slot over (`tempo_audio::slot`) on a stand-in radio that takes 300 ms over each of Split
//! Operation's writes. The key holds the Engine through those writes, over a second here, so a Stop
//! that only waited for the Engine would land after the key. It is counted on the lock-free Stop TX
//! (`tempo_app::engine::StopTx`) instead, which the key reads between the writes and just before it
//! keys, as the desktop's Stop TX and a browser's Stop are.
//!
//! Each test runs in a process of its own: the station's registered count is one for the whole
//! process, and another test's engine or another test's Stop must not reach it.
use super::from_afar::the_apps_handlers;
use super::*;
use std::io::{BufRead, BufReader, Write};
use tempo_app::engine::{Engine, StopTx};
use tempo_audio::backend::MockBackend;
use tempo_audio::rig::Rig;

/// How long the radio takes over each of split's writes (an FTDX10 behind Hamlib takes 190 ms).
const WRITE: Duration = Duration::from_millis(300);
/// How far into the first write the Stop is pressed.
const INTO: Duration = Duration::from_millis(100);
/// What the over sends before its key, and the key.
const WRITES: [&str; 4] = ["S 1 VFOB", "I 14073000", "X PKTUSB -1", "S 1 VFOB"];
const KEY: &str = "T 1";
const UNKEY: &str = "T 0";

/// Runs the test named `name` here in a child process, this same test binary run for it alone.
/// `true` in the child, which goes on to the test's body.
fn in_a_process_of_its_own(name: &str) -> bool {
    const CHILD: &str = "NEXUS_ROAD_STOP_PRE_KEY_CHILD";
    if std::env::var_os(CHILD).is_some() {
        return true;
    }
    let me = format!("{}::{name}", module_path!().split_once("::").unwrap().1);
    let exe = std::env::current_exe().expect("test binary");
    let out = tempo_core::process::command(exe)
        .args([me.as_str(), "--exact", "--nocapture", "--test-threads=1"])
        .env(CHILD, "1")
        .output()
        .expect("re-run this test binary");
    let shown = format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    for line in shown.lines().filter(|line| line.contains("measured:")) {
        eprintln!("{line}");
    }
    assert!(out.status.success(), "run alone, it failed:\n{shown}");
    assert!(
        shown.contains("1 passed"),
        "CONTROL: the child ran no test:\n{shown}"
    );
    false
}

/// Each line the radio received, and when.
type Lines = Arc<Mutex<Vec<(Instant, String)>>>;

/// A radio on CAT that takes [`WRITE`] over each of split's writes and answers the rest at once.
fn slow_radio() -> (String, Lines) {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let at = listener.local_addr().unwrap().to_string();
    let lines = Lines::default();
    let got = lines.clone();
    std::thread::spawn(move || {
        for link in listener.incoming().flatten() {
            let mut answers = link.try_clone().unwrap();
            for line in BufReader::new(link).lines().map_while(Result::ok) {
                let line = line.trim().to_string();
                if line.is_empty() {
                    continue;
                }
                got.lock().unwrap().push((Instant::now(), line.clone()));
                if ["S ", "I ", "X "]
                    .iter()
                    .any(|write| line.starts_with(write))
                {
                    std::thread::sleep(WRITE);
                }
                let answer = if line == "f" {
                    "14074000\n"
                } else {
                    "RPRT 0\n"
                };
                if answers.write_all(answer.as_bytes()).is_err() {
                    break;
                }
            }
        }
    });
    (at, lines)
}

fn now_ms() -> f64 {
    let since = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH);
    since.unwrap().as_secs_f64() * 1000.0
}

/// An FT8 over waiting for its slot, as the operator asked for it: TX on, Split Operation = Rig, a
/// TX offset whose shift needs all four of split's writes on a new connection, and the engine's
/// clock at a slot's start.
fn an_over_waits(e: &mut Engine) {
    let mut settings = e.settings().clone();
    settings.split_mode = tempo_app::settings::SplitMode::Rig;
    e.apply_settings(settings);
    e.set_tx_enabled(true);
    e.set_tx_offset(750.0);
    e.broadcast("CQ TEST W9XYZ EN52");
    let period = e.active_slot_secs() * 1000.0;
    e.set_clock_offset_ms(Some(now_ms().rem_euclid(period) as i64));
}

/// The radio loop from the over's slot on, on a thread of its own: one tick holds the Engine
/// through the over's build, split's writes and the key, as the loop's does; then a tick every
/// 20 ms takes a halt's abort and unkeys, as the loop's hard stop does. It ends once a halt has
/// been taken, or `for_at_most` after the key's tick. Whether the over went out, and how long its
/// tick held the Engine.
fn the_loop_keys(
    engine: crate::SharedEngine,
    radio: String,
    for_at_most: Duration,
) -> std::thread::JoinHandle<(bool, Duration)> {
    std::thread::spawn(move || {
        let mut rig = Rig::rigctld(&radio);
        // The longer wait a slow link gets, so a loaded machine never makes a write time out.
        rig.set_slow_transport(true);
        let mut backend = MockBackend::new();
        let mut e = engine.lock().unwrap();
        let _ = e.take_slot_tx_abort();
        let held = Instant::now();
        let now = now_ms() - e.clock_offset_ms().unwrap_or(0) as f64;
        let act = tempo_audio::slot::slot_tx_phase(
            &mut e,
            &mut rig,
            &mut Default::default(),
            &mut backend,
            &mut tempo_audio::frames::RxRing::new(),
            0,
            now,
            false,
            None,
            None,
            false,
        );
        let held = held.elapsed();
        drop(e);
        let keyed = Instant::now();
        while keyed.elapsed() < for_at_most {
            std::thread::sleep(TICK);
            if engine.lock().unwrap().take_slot_tx_abort() {
                break;
            }
        }
        if rig.keyed {
            rig.ptt(false).unwrap();
        }
        (act.tx_this_slot && !backend.played.is_empty(), held)
    })
}

/// When the radio received `line` first, waited for up to ten seconds.
async fn received(lines: &Lines, line: &str) -> Instant {
    let waiting = Instant::now();
    loop {
        let at = when(lines, line);
        if let Some(at) = at {
            return at;
        }
        assert!(
            waiting.elapsed() < Duration::from_secs(10),
            "premise: the radio never received {line:?}"
        );
        tokio::time::sleep(Duration::from_millis(2)).await;
    }
}

fn when(lines: &Lines, line: &str) -> Option<Instant> {
    let lines = lines.lock().unwrap();
    lines.iter().find(|(_, l)| l == line).map(|(at, _)| *at)
}

fn sent(lines: &Lines) -> Vec<String> {
    lines
        .lock()
        .unwrap()
        .iter()
        .map(|(_, l)| l.clone())
        .collect()
}

/// The roadside's engine, its count registered as the station's own, as the app does at its start.
fn registered(r: &Roadside) -> (crate::SharedEngine, StopTx) {
    let engine = r.s.shared.engine.clone();
    let count = engine.lock().unwrap().stop_tx_handle();
    tempo_app::engine::register_station_stop_tx(count.clone());
    (engine, count)
}

/// ⛔ A STOP ON THE ROAD ALONE, WHILE THE RADIO LOOP HOLDS THE ENGINE THROUGH AN OVER'S KEY-TIME
/// WRITES, KEYS NOTHING. Pressed 100 ms into the first of four writes of 300 ms each: it is
/// acknowledged and counted while the Engine is still held, the write in flight finishes, no other
/// follows and the radio never keys. CONTROL: with no Stop the same over sends all four writes,
/// keys and plays.
#[test]
fn a_stop_on_the_road_during_an_overs_split_writes_keys_nothing() {
    if !in_a_process_of_its_own("a_stop_on_the_road_during_an_overs_split_writes_keys_nothing") {
        return;
    }
    let _alone = alone();
    on_a_runtime(3, async {
        for stops in [false, true] {
            let app = App::new();
            let r = roadside(&app);
            let (engine, count) = registered(&r);
            let mut seat = seated(&r).await;
            an_over_waits(&mut engine.lock().unwrap());
            let (at, lines) = slow_radio();
            let before = count.presses();
            let wait = if stops { 5 * WRITE } else { WRITE };
            let radio = the_loop_keys(engine.clone(), at, wait);
            let first = received(&lines, WRITES[0]).await;
            if !stops {
                let (went_out, _) = radio.join().unwrap();
                assert!(went_out, "CONTROL: the over went out");
                let all: Vec<&str> = WRITES.into_iter().chain([KEY, UNKEY]).collect();
                assert_eq!(sent(&lines), all, "CONTROL: four writes, then the key");
                continue;
            }
            tokio::time::sleep_until((first + INTO).into()).await;
            let pressed = Instant::now();
            let took = seat.road.road_stop(1, Duration::from_secs(2)).await;
            let (counted, held) = (count.presses() - before, engine.try_lock().is_err());
            assert!(took.is_some(), "CONTROL: the Stop was acknowledged");
            assert!(held, "premise: the key still holds the Engine");
            let (went_out, tick) = radio.join().unwrap();
            let since = |line| when(&lines, line).map(|at| at.saturating_duration_since(pressed));
            eprintln!(
                "measured: a Stop on the road alone, {INTO:?} into an over's first write of \
                 {WRITE:?}: acknowledged after {took:?}, counted {counted} while the Engine was \
                 held; the key {:?} and the unkey {:?} after the Stop; the Engine held {tick:?}; \
                 the radio got {:?}",
                since(KEY),
                since(UNKEY),
                sent(&lines)
            );
            assert!(came_to_a_stop(&r.s).await, "the Stop's verbs ran");
            assert!(
                !sent(&lines).iter().any(|line| line == KEY) && !went_out,
                "keyed {:?} after the Stop",
                since(KEY)
            );
            assert_eq!(sent(&lines), WRITES[..1], "written after the Stop");
            assert_eq!(counted, 1, "one Stop, counted before the Engine was free");
        }
    });
}

/// ⛔ ONE STOP BY BOTH ROADS, AS A COMPUTER SENDS IT, IS COUNTED BY EACH AND DOES NO HARM: during an
/// over's key-time writes it keys nothing, and once both have run, the next over the operator asks
/// for goes out whole. The count is only ever compared with what it was as an over began, so a
/// Stop counted before that is no Stop of the over's. CONTROL: both roads' Stops ran, and TX was
/// off before the operator turned it on again.
#[test]
fn a_stop_by_both_roads_keys_nothing_and_the_next_over_goes_out() {
    if !in_a_process_of_its_own("a_stop_by_both_roads_keys_nothing_and_the_next_over_goes_out") {
        return;
    }
    let _alone = alone();
    on_a_runtime(3, async {
        let app = App::new();
        let mut r = roadside(&app);
        let (_app, got) = the_apps_handlers(&mut r);
        let (engine, count) = registered(&r);
        let mut seat = seated(&r).await;
        an_over_waits(&mut engine.lock().unwrap());
        let (at, lines) = slow_radio();
        let before = count.presses();
        let radio = the_loop_keys(engine.clone(), at, 5 * WRITE);
        let first = received(&lines, WRITES[0]).await;
        tokio::time::sleep_until((first + INTO).into()).await;
        let by_link = json!({"type":"call","id":1,"cmd":"halt_tx","args":{},"stops":1});
        send(&mut seat.socket, by_link).await;
        let by_road = seat.road.road_stop(1, Duration::from_secs(2)).await;
        assert!(by_road.is_some(), "CONTROL: the road's Stop");
        // The link's handler runs on a thread of its own: it counts a moment after it is read.
        let mut counted = 0;
        while counted < 2 {
            let now = count.presses() - before;
            if engine.try_lock().is_ok() {
                break;
            }
            counted = now;
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
        assert_eq!(counted, 2, "each road counted the Stop, the Engine held");
        let (went_out, _) = radio.join().unwrap();
        assert!(!went_out, "the stopped over went out");
        assert_eq!(sent(&lines), WRITES[..1], "written or keyed after the Stop");
        // Both have run once the count holds the two presses and each road's own halt.
        let waiting = Instant::now();
        while count.presses() < before + 4 && waiting.elapsed() < Duration::from_secs(10) {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        assert_eq!(count.presses(), before + 4, "CONTROL: both Stops ran");
        assert!(came_to_a_stop(&r.s).await, "CONTROL: TX off");
        assert_eq!(got.lock().unwrap().len(), 1, "CONTROL: the link's halt_tx");

        an_over_waits(&mut engine.lock().unwrap());
        let (at, lines) = slow_radio();
        let next = the_loop_keys(engine, at, WRITE);
        let (went_out, _) = next.join().unwrap();
        assert!(went_out, "the next over never went out: {:?}", sent(&lines));
        let all: Vec<&str> = WRITES.into_iter().chain([KEY, UNKEY]).collect();
        assert_eq!(sent(&lines), all, "the next over's writes and key");
        assert_eq!(count.presses(), before + 4, "a Stop counted again later");
    });
}
