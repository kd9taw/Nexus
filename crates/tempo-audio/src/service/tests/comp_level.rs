//! The speech compressor's level read back from an Icom shows the radio's own step (#633).
//!
//! Icom's CI-V reference gives `14 0E` as `0000=0 to 0255=10`: eleven steps over the byte. An
//! IC-7300 answers with a byte inside the step its knob is on, so at 0 the read was about 4 % and
//! at 10 about 96 %, on Hamlib's Icom backend and Nexus's own Icom link alike (both hand the loop
//! the byte over 255). These tests drive the real heavy poll against a rigctld that answers
//! `l COMP` with the fraction each link sends and read what the engine shows.

use super::*;

/// A rigctld that answers `l COMP` with `comp` and every other read with a plausible value.
fn rigctld_with_comp(comp: &'static str) -> String {
    use std::io::{BufRead, BufReader, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = format!("127.0.0.1:{}", listener.local_addr().unwrap().port());
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { break };
            let mut reader = BufReader::new(match stream.try_clone() {
                Ok(r) => r,
                Err(_) => continue,
            });
            let mut line = String::new();
            loop {
                line.clear();
                match reader.read_line(&mut line) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {}
                }
                let reply = match line.trim() {
                    "f" => "14200000\n".to_string(),
                    "m" => "USB\n2400\n".to_string(),
                    "t" => "0\n".to_string(),
                    "v" => "VFOA\n".to_string(),
                    "l COMP" => format!("{comp}\n"),
                    "l STRENGTH" => "-3\n".to_string(),
                    "l NOTCHF" => "1000\n".to_string(),
                    "l AGC" => "5\n".to_string(),
                    "l ATT" | "l PREAMP" => "0\n".to_string(),
                    r if r.starts_with("l ") => "0.5\n".to_string(),
                    r if r.starts_with("u ") => "0\n".to_string(),
                    _ => "RPRT 0\n".to_string(),
                };
                if stream.write_all(reply.as_bytes()).is_err() {
                    break;
                }
            }
        }
    });
    addr
}

/// The COMP level the engine shows after one heavy poll of a radio of Hamlib model `model`
/// whose link reads `l COMP` as `comp`.
fn comp_shown(model: u32, comp: &'static str) -> Option<f32> {
    let engine = Arc::new(Mutex::new(Engine::new("W9XYZ", "EN37", 0)));
    {
        let mut e = engine.lock().unwrap();
        let mut s = e.settings().clone();
        s.rig_model = model;
        e.apply_settings(s);
    }
    let mut backend = MockBackend::new();
    let mut rig = Rig::rigctld(&rigctld_with_comp(comp));
    // Opened the way every CAT link is, where it learns its radio's model.
    let _ = probe_cat(
        &mut rig,
        &Transport::from_settings(engine.lock().unwrap().settings()),
    );
    let mut state = loop_state_for(&engine);
    read_back_scene(&engine, &mut state);
    let (sinks, mut ra, mut rr) = (no_sinks(), mock_reopen_audio(), mock_reopen_rig());
    let mut station = StationSinks::new();
    state
        .step(
            &engine,
            &mut backend,
            &mut rig,
            &sinks,
            100_000.0,
            &mut ra,
            &mut rr,
            &mut station,
        )
        .unwrap();
    let shown = engine.lock().unwrap().snapshot().radio.comp_level;
    shown
}

/// Hamlib's `rigs/icom` model of the IC-7300 (`RIG_MAKE_MODEL(RIG_ICOM, 73)`).
const IC7300: u32 = 3073;

/// The reporter's two readings, as each link sends them: Hamlib's Icom backend the byte over 255
/// (`icom_get_level`: `val->f = (float) icom_val / 255`), Nexus's own Icom link the same (to two
/// places before it went to six). The knob at 0 shows 0 %, at 10 shows 100 %, and in the middle its step.
#[test]
fn an_icom_compressor_level_reads_as_the_radios_own_step() {
    for (comp, step) in [
        ("0.043137", 0.0),
        ("0.04", 0.0),
        ("0.956863", 1.0),
        ("0.96", 1.0),
        ("0.498039", 0.5),
        ("0.50", 0.5),
    ] {
        assert_eq!(
            comp_shown(IC7300, comp),
            Some(step),
            "an IC-7300 reading {comp} is on step {}",
            step * 10.0
        );
    }
}

/// CONTROL: a radio outside Hamlib's Icom backend reports a continuous level, shown as read
/// (the Yaesu FTX-1, model 1051).
#[test]
fn a_compressor_level_outside_the_icom_backend_is_shown_as_read() {
    assert_eq!(comp_shown(1051, "0.04"), Some(0.04));
    assert_eq!(comp_shown(1051, "0.96"), Some(0.96));
}
