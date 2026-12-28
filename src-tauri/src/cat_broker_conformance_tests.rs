//! The CAT broker, as programs see it: recorded sessions of real clients replayed byte for byte,
//! and the program-control reads (split, VFOs, lists, meters) against a real engine.
//!
//! ⭐ THE REPLAYS ARE THE CONFORMANCE SUITE. Each file in `tests/fixtures/cat_broker/` is a session
//! a real client held with this broker: the lines it sent and the bytes it was answered, captured
//! from the client's own wire trace (Hamlib's `-vvvvv` hex dump). The client finished its session
//! without an error each time, so these bytes are ones it accepts. A change that moves any of them
//! fails here, in CI, before an operator finds it. The files name how each was taken; the
//! recording server is [`serve_the_cat_broker_for_a_recording_session`].

use crate::{engine_lock, EngineRig, SharedEngine};
use std::io::{Read, Write};
use std::sync::Arc;
use tempo_app::settings::{OperatingMode, Settings};
use tempo_audio::rigctld_server::{handle_line, RigBackend};

/// The engine every session was recorded against: Digital on 20 m, 14.074 MHz, transmit off.
fn engine() -> SharedEngine {
    Arc::new(std::sync::Mutex::new(
        tempo_app::engine::Engine::with_settings(Settings {
            operating_mode: OperatingMode::Digital,
            band: "20m".into(),
            dial_mhz: 14.074,
            sideband: "USB".into(),
            ..Settings::default()
        }),
    ))
}

/// A broker on a free loopback port, serving `shared`.
fn broker(shared: SharedEngine) -> std::net::SocketAddr {
    let backend: Arc<dyn RigBackend> = Arc::new(EngineRig::new(shared));
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    std::thread::spawn(move || tempo_audio::rigctld_server::serve(listener, backend));
    addr
}

/// A reply as a fixture writes it: `\n`, `\t`, `\0`, `\xNN` and `\\` escaped.
fn unescape(s: &str) -> Vec<u8> {
    let mut out = Vec::new();
    let mut it = s.bytes();
    while let Some(b) = it.next() {
        if b != b'\\' {
            out.push(b);
            continue;
        }
        match it.next() {
            Some(b'n') => out.push(b'\n'),
            Some(b't') => out.push(b'\t'),
            Some(b'0') => out.push(0),
            Some(b'\\') => out.push(b'\\'),
            Some(b'x') => {
                let hex: String = [it.next().unwrap(), it.next().unwrap()]
                    .iter()
                    .map(|&c| c as char)
                    .collect();
                out.push(u8::from_str_radix(&hex, 16).unwrap());
            }
            other => panic!("bad escape \\{other:?} in {s:?}"),
        }
    }
    out
}

/// The request lines and their expected replies in a session file.
fn session(text: &str) -> Vec<(String, Vec<u8>)> {
    let mut out: Vec<(String, Vec<u8>)> = Vec::new();
    for line in text.lines() {
        if let Some(req) = line.strip_prefix("> ") {
            out.push((req.to_string(), Vec::new()));
        } else if let Some(rep) = line.strip_prefix("< ") {
            out.last_mut().expect("a reply before any request").1 = unescape(rep);
        }
    }
    out
}

fn fixtures() -> Vec<(String, String)> {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/cat_broker");
    let mut files: Vec<_> = std::fs::read_dir(&dir)
        .unwrap_or_else(|e| panic!("{}: {e}", dir.display()))
        .map(|e| e.unwrap().path())
        .filter(|p| p.extension().is_some_and(|x| x == "session"))
        .collect();
    files.sort();
    files
        .into_iter()
        .map(|p| {
            (
                p.file_name().unwrap().to_string_lossy().into_owned(),
                std::fs::read_to_string(&p).unwrap(),
            )
        })
        .collect()
}

/// ⭐ EVERY RECORDED SESSION REPLAYS BYTE FOR BYTE, one connection each, against a fresh engine.
/// Each reply is read to exactly its recorded length, so a reply that grew shows up as the head of
/// the next one; the session ends on `\chk_vfo`, so a tail that grew shows up there.
#[test]
fn recorded_client_sessions_replay_byte_for_byte() {
    let all = fixtures();
    // The positive control on the suite itself: every recorded session is here, by name, and no
    // other. A count alone let a deleted session pass; a session added must be named here too.
    let names: Vec<&str> = all.iter().map(|(n, _)| n.as_str()).collect();
    assert_eq!(
        names,
        [
            "cqrlog-poll-from-source.session",
            "freedv-via-hamlib-4.6.5.session",
            "hamlib-4.6.5-chained-rigctld.session",
            "hamlib-4.6.5-rigctl-meters.session",
            "hamlib-4.6.5-rigctl-mode-set.session",
            "hamlib-4.6.5-rigctl-reads.session",
            "varac-long-forms-from-record.session",
            "wsjtx-3.0.2-startup-via-hamlib-4.6.5.session",
        ],
        "the recorded sessions"
    );
    for (name, text) in all {
        let steps = session(&text);
        assert!(!steps.is_empty(), "{name}: no requests");
        let addr = broker(engine());
        let mut c = std::net::TcpStream::connect(addr).unwrap();
        c.set_read_timeout(Some(std::time::Duration::from_secs(3)))
            .unwrap();
        let ending = [("\\chk_vfo".to_string(), b"CHKVFO 0\n".to_vec())];
        for (i, (req, want)) in steps.iter().chain(ending.iter()).enumerate() {
            c.write_all(format!("{req}\n").as_bytes()).unwrap();
            let mut got = vec![0u8; want.len()];
            c.read_exact(&mut got).unwrap_or_else(|e| {
                panic!(
                    "{name} step {i} {req:?}: {e}; wanted {:?}",
                    String::from_utf8_lossy(want)
                )
            });
            assert_eq!(
                String::from_utf8_lossy(&got),
                String::from_utf8_lossy(want),
                "{name} step {i}: {req:?}"
            );
        }
    }
}

/// The replay is a real check: a session whose recorded reply is wrong by one byte fails it.
#[test]
fn a_replay_with_one_wrong_byte_fails() {
    let addr = broker(engine());
    let mut c = std::net::TcpStream::connect(addr).unwrap();
    c.set_read_timeout(Some(std::time::Duration::from_secs(3)))
        .unwrap();
    let steps = session("> f\n< 14074001\\n\n");
    c.write_all(b"f\n").unwrap();
    let mut got = vec![0u8; steps[0].1.len()];
    c.read_exact(&mut got).unwrap();
    assert_ne!(got, steps[0].1);
    assert_eq!(got, b"14074000\n");
}

/// Read one line's whole answer from a broker backend.
fn ask(rig: &EngineRig, line: &str) -> String {
    handle_line(line, rig).reply
}

/// P3: THE SPLIT IS THE TRANSMIT GATE'S OWN VERDICT. Simplex: off, TX VFO A, TX on the dial. A
/// split the radio acknowledged: on, VFO B, its frequency, and VFO B described. A split the radio
/// may have that nothing vouches for: not answered at all, never "off".
#[test]
fn split_reads_are_the_transmit_gates_verdict() {
    let shared = engine();
    let rig = EngineRig::new(shared.clone());
    assert_eq!(ask(&rig, "s"), "0\nVFOA\n");
    assert_eq!(ask(&rig, "i"), "14074000\n");
    assert_eq!(ask(&rig, "x"), "PKTUSB\n2700\n");
    assert_eq!(
        ask(&rig, "\\get_vfo_info VFOA"),
        "14074000\nPKTUSB\n2700\n0\n0\n"
    );
    assert_eq!(ask(&rig, "\\get_vfo_info VFOB"), "RPRT -11\n");

    engine_lock(&shared).rig_split_applied(14_076_000);
    assert_eq!(ask(&rig, "s"), "1\nVFOB\n");
    assert_eq!(
        ask(&rig, "+s"),
        "get_split_vfo:\nSplit: 1\nTX VFO: VFOB\nRPRT 0\n"
    );
    assert_eq!(ask(&rig, "i"), "14076000\n");
    assert_eq!(
        ask(&rig, "\\get_vfo_info VFOB"),
        "14076000\nPKTUSB\n2700\n1\n0\n"
    );
    let info = ask(&rig, "\\get_rig_info");
    assert!(
        info.starts_with(
            "VFO=VFOA Freq=14074000 Mode=PKTUSB Width=2700 RX=1 TX=0\n\
             VFO=VFOB Freq=14076000 Mode=PKTUSB Width=2700 RX=0 TX=1\nSplit=1 SatMode=0\n"
        ),
        "{info:?}"
    );

    engine_lock(&shared).rig_split_unknown();
    for read in ["s", "i", "x", "\\get_vfo_info VFOA", "\\get_rig_info"] {
        assert_eq!(
            ask(&rig, read),
            "RPRT -11\n",
            "{read} with the split unverified"
        );
    }
}

/// A REVERSED SPLIT IS NAMED RELATIVE TO `v`. With VFO B selected on an Icom that then transmits
/// on A, `v` still answers VFO A (WSJT-X decides which VFO it writes from `v`), so every per-VFO
/// read names the receive side VFO A and the transmit side VFO B, as in a straight split: `s` says
/// VFO B transmits, VFO A's row is the dial and VFO B's is where the radio transmits. Only the
/// letters differ from the radio's panel; every frequency is the radio's own.
#[test]
fn a_reversed_split_is_named_relative_to_v() {
    let shared = engine();
    let rig = EngineRig::new(shared.clone());
    {
        let mut e = engine_lock(&shared);
        e.rig_split_applied(14_076_000);
        // VFO B selected; the radio now receives on B (14.076) and transmits on A (14.074).
        e.observe_rig_freq_after_vfo_select(14_076_000, true);
    }
    assert_eq!(
        ask(&rig, "i"),
        "14074000\n",
        "the gate judges the radio's VFO A"
    );
    assert_eq!(ask(&rig, "v"), "VFOA\n");
    assert_eq!(ask(&rig, "s"), "1\nVFOB\n");
    assert_eq!(
        ask(&rig, "+s"),
        "get_split_vfo:\nSplit: 1\nTX VFO: VFOB\nRPRT 0\n"
    );
    assert_eq!(
        ask(&rig, "\\get_vfo_info VFOA"),
        "14076000\nPKTUSB\n2700\n1\n0\n"
    );
    assert_eq!(
        ask(&rig, "\\get_vfo_info VFOB"),
        "14074000\nPKTUSB\n2700\n1\n0\n"
    );
}

/// EVERY SPLIT READ TELLS ONE STORY, straight and reversed, and names the VFOs relative to `v`.
/// From one engine state, `s` (the TX VFO), `i` (where the radio transmits), `f` (the dial),
/// `\get_vfo_info` for each VFO and `\get_rig_info` (its TX=1 and RX=1 rows) must name the same
/// transmitter and the same receiver. `v` answers VFOA in both, on purpose (WSJT-X decides which
/// VFO it writes from `v`), so the VFO `v` names is always the receiver and the other the
/// transmitter: in a reversed split the letters are relative, the frequencies the radio's own.
#[test]
fn every_split_read_agrees_straight_and_reversed() {
    let tail = "Split=1 SatMode=0\nRig=NET rigctl\nApp=Hamlib\nVersion=20241103 1.1.0\nModel=2\n";
    // (state, dial, TX freq, the whole \get_rig_info answer)
    let cases = [
        (
            "straight",
            "14074000",
            "14076000",
            format!(
                "VFO=VFOA Freq=14074000 Mode=PKTUSB Width=2700 RX=1 TX=0\n\
                 VFO=VFOB Freq=14076000 Mode=PKTUSB Width=2700 RX=0 TX=1\n\
                 {tail}CRC=0xbfd056f0\n\n"
            ),
        ),
        (
            "reversed",
            "14076000",
            "14074000",
            format!(
                "VFO=VFOA Freq=14076000 Mode=PKTUSB Width=2700 RX=1 TX=0\n\
                 VFO=VFOB Freq=14074000 Mode=PKTUSB Width=2700 RX=0 TX=1\n\
                 {tail}CRC=0x98c9287a\n\n"
            ),
        ),
    ];
    for (state, dial, tx, rig_info) in cases {
        let shared = engine();
        let rig = EngineRig::new(shared.clone());
        {
            let mut e = engine_lock(&shared);
            e.rig_split_applied(14_076_000);
            if state == "reversed" {
                // VFO B selected; the radio receives on B (14.076) and transmits on A (14.074).
                e.observe_rig_freq_after_vfo_select(14_076_000, true);
            }
        }
        assert_eq!(ask(&rig, "v"), "VFOA\n", "{state}: v stays VFOA");
        // The receiver is the VFO `v` names; the transmitter is the other one.
        let (rx_vfo, tx_vfo) = ("VFOA", "VFOB");
        assert_eq!(ask(&rig, "s"), format!("1\n{tx_vfo}\n"), "{state}: s");
        assert_eq!(ask(&rig, "i"), format!("{tx}\n"), "{state}: i");
        assert_eq!(ask(&rig, "f"), format!("{dial}\n"), "{state}: f");
        assert_eq!(
            ask(&rig, &format!("\\get_vfo_info {tx_vfo}")),
            format!("{tx}\nPKTUSB\n2700\n1\n0\n"),
            "{state}: the TX VFO's row"
        );
        assert_eq!(
            ask(&rig, &format!("\\get_vfo_info {rx_vfo}")),
            format!("{dial}\nPKTUSB\n2700\n1\n0\n"),
            "{state}: the RX VFO's row"
        );
        assert_eq!(
            ask(&rig, "\\get_vfo_info currVFO"),
            format!("{dial}\nPKTUSB\n2700\n1\n0\n"),
            "{state}: currVFO is the dial"
        );
        let info = ask(&rig, "\\get_rig_info");
        assert_eq!(info, rig_info, "{state}: \\get_rig_info");
        // And the same story read off the answer itself, not off the literal.
        let row = |flag: &str| {
            info.lines()
                .find(|l| l.starts_with("VFO=") && l.ends_with(flag))
                .unwrap_or_else(|| panic!("{state}: no row ending {flag}"))
                .to_string()
        };
        let tx_row = row("RX=0 TX=1");
        let rx_row = row("RX=1 TX=0");
        assert!(
            tx_row.starts_with(&format!("VFO={tx_vfo} Freq={tx} ")),
            "{state}: {tx_row}"
        );
        assert!(
            rx_row.starts_with(&format!("VFO={rx_vfo} Freq={dial} ")),
            "{state}: {rx_row}"
        );
    }
}

/// HAMLIB'S CLIENT NEVER CACHES THE TRANSMIT FREQUENCY AS THE DIAL. A program built on Hamlib's
/// library (NET rigctl) reads the split frequency with `rig_get_split_freq`, which sends what is
/// replayed here, in this order (Hamlib 4.6.5's wire trace): `s`, then `V <the TX VFO s named>`,
/// and only if that is accepted `i` and `V VFOA` to go back. The `i` answer is cached under the
/// VFO it switched to, and the next `f` is answered from that cache, without asking Nexus, when
/// the cached VFO is the current one `v` names (for about a second). So the answer that matters
/// is the `f` the program SEES, modelled here as Hamlib's cache gives it: it must be the dial,
/// straight and reversed. It was the transmit frequency when a reversed split's `s` named VFO A.
#[test]
fn hamlibs_split_freq_read_never_shows_the_tx_frequency_as_the_dial() {
    for (state, dial) in [("straight", "14074000\n"), ("reversed", "14076000\n")] {
        let shared = engine();
        let rig = EngineRig::new(shared.clone());
        {
            let mut e = engine_lock(&shared);
            e.rig_split_applied(14_076_000);
            if state == "reversed" {
                e.observe_rig_freq_after_vfo_select(14_076_000, true);
            }
        }
        let s = ask(&rig, "s");
        let tx_vfo = s.lines().nth(1).unwrap_or_else(|| panic!("{state}: {s:?}"));
        let mut cached: Option<(String, String)> = None;
        if ask(&rig, &format!("V {tx_vfo}")) == "RPRT 0\n" {
            cached = Some((format!("{tx_vfo}\n"), ask(&rig, "i")));
            assert_eq!(ask(&rig, "V VFOA"), "RPRT 0\n", "{state}: back to VFO A");
        }
        let current = ask(&rig, "v");
        let seen = match cached {
            Some((vfo, hz)) if vfo == current => hz,
            _ => ask(&rig, "f"),
        };
        assert_eq!(
            seen, dial,
            "{state}: the dial the program sees after reading the split"
        );
        assert_eq!(ask(&rig, "f"), dial, "{state}: f itself");
    }
}

/// RIT IS ANSWERED ONLY WHERE THE CONNECTION CAN SET IT, the guard XIT has: through OmniRig's
/// shim, which refuses `J`, a requested offset never reached the radio, so `j` is not available.
#[test]
fn rit_is_not_answered_where_the_connection_refuses_it() {
    let shared = engine();
    let rig = EngineRig::new(shared.clone());
    engine_lock(&shared).request_rit(150);
    assert_eq!(ask(&rig, "j"), "150\n", "a connection that sets RIT");

    let omnirig = Arc::new(std::sync::Mutex::new(
        tempo_app::engine::Engine::with_settings(Settings {
            operating_mode: OperatingMode::Digital,
            band: "20m".into(),
            dial_mhz: 14.074,
            sideband: "USB".into(),
            rig_conn: "omnirig".into(),
            ..Settings::default()
        }),
    ));
    let rig = EngineRig::new(omnirig.clone());
    engine_lock(&omnirig).request_rit(150);
    assert_eq!(ask(&rig, "j"), "RPRT -11\n", "OmniRig refuses J");
}

/// P3: `V` takes VFO A only, and says no to anything else; the lists say what is there.
#[test]
fn vfo_b_is_refused_and_the_lists_say_what_the_broker_takes() {
    let rig = EngineRig::new(engine());
    assert_eq!(ask(&rig, "V VFOA"), "RPRT 0\n");
    assert_eq!(ask(&rig, "V VFOB"), "RPRT -1\n");
    assert_eq!(ask(&rig, "V Sub"), "RPRT -1\n");
    assert_eq!(ask(&rig, "v"), "VFOA\n");
    assert_eq!(ask(&rig, "V ?"), "VFOA \nRPRT 0\n");
    assert_eq!(ask(&rig, "\\get_vfo_list"), "VFOA VFOB \0\n");
    assert_eq!(
        ask(&rig, "M ?"),
        "AM CW USB LSB RTTY FM CWR RTTYR PKTLSB PKTUSB PKTFM\nRPRT 0\n"
    );
    // Every word listed is one `M` understands (refused or granted by the section, never unknown).
    for word in "AM CW USB LSB RTTY FM CWR RTTYR PKTLSB PKTUSB PKTFM".split(' ') {
        assert!(crate::parse_cat_mode(word).is_some(), "{word}");
    }
    assert_eq!(ask(&rig, "j"), "0\n");
    assert_eq!(ask(&rig, "z"), "0\n");
}

/// P4: THE METERS, READ-ONLY. Each level answers the engine's own reading, and `RPRT -11` while it
/// has none (unkeyed, SWR and power are blanked); no level is settable through the broker.
#[test]
fn meters_read_the_engines_readings_and_nothing_else() {
    let shared = engine();
    let rig = EngineRig::new(shared.clone());
    for level in ["STRENGTH", "SWR", "RFPOWER_METER_WATTS", "RFPOWER", "ALC"] {
        assert_eq!(
            ask(&rig, &format!("l {level}")),
            "RPRT -11\n",
            "{level} with no reading"
        );
    }
    assert_eq!(ask(&rig, "l ?"), "SWR STRENGTH RFPOWER_METER_WATTS \n\n");
    {
        let mut e = engine_lock(&shared);
        e.observe_rig_smeter(-12);
        e.observe_rig_tx_meters(Some(1.5), None, Some(48.5), None);
    }
    assert_eq!(ask(&rig, "l STRENGTH"), "-12\n");
    assert_eq!(ask(&rig, "l SWR"), "1.5\n");
    assert_eq!(ask(&rig, "l RFPOWER_METER_WATTS"), "48.5\n");
    assert_eq!(ask(&rig, "+l SWR"), "get_level: SWR\n1.5\nRPRT 0\n");
    engine_lock(&shared).clear_rig_tx_meters();
    assert_eq!(ask(&rig, "l SWR"), "RPRT -11\n", "blanked at the unkey");
    for set in [
        "L RFPOWER 0.5",
        "L SWR 1",
        "\\set_level STRENGTH 0",
        "+L RFPOWER 1",
    ] {
        assert!(
            ask(&rig, set).ends_with("RPRT -11\n"),
            "{set}: the broker sets no level"
        );
    }
}

/// THE WATTS ARE THE RADIO'S MEASUREMENT. Nexus's own estimate (the meter's `PO≈`, from a radio
/// that reports only a share of its meter) is not served as the radio's watts: another program
/// would show or log it as measured. With only an estimate the level is not available.
#[test]
fn an_estimated_power_is_not_served_as_the_radios_watts() {
    let shared = engine();
    let rig = EngineRig::new(shared.clone());
    engine_lock(&shared).observe_rig_tx_po_estimate(40.0);
    assert_eq!(
        ask(&rig, "l RFPOWER_METER_WATTS"),
        "RPRT -11\n",
        "an estimate"
    );
    engine_lock(&shared).observe_rig_tx_meters(None, None, Some(48.5), None);
    assert_eq!(
        ask(&rig, "l RFPOWER_METER_WATTS"),
        "48.5\n",
        "a measurement"
    );
}

/// THE S-METER IS A RECEIVE READING. On the air there is none: the last one is from before the
/// key, so `l STRENGTH` is not available until the radio receives again.
#[test]
fn the_s_meter_is_not_available_on_the_air() {
    let shared = engine();
    let rig = EngineRig::new(shared.clone());
    engine_lock(&shared).observe_rig_smeter(-12);
    assert_eq!(ask(&rig, "l STRENGTH"), "-12\n", "receiving");
    engine_lock(&shared).observe_rig_ptt(true);
    assert_eq!(ask(&rig, "l STRENGTH"), "RPRT -11\n", "keyed");
    engine_lock(&shared).observe_rig_ptt(false);
    assert_eq!(ask(&rig, "l STRENGTH"), "-12\n", "receiving again");
}

/// P8 AT THE ENGINE: every read this phase serves leaves the station where it was: the dial, the
/// mode, the transmit latch and the air.
#[test]
fn the_program_reads_move_nothing() {
    let shared = engine();
    let rig = EngineRig::new(shared.clone());
    let state = |e: &tempo_app::engine::Engine| {
        (
            e.settings().dial_mhz,
            e.rig_mode_effective(),
            e.tx_enabled(),
            e.on_air(),
            e.settings().band.clone(),
        )
    };
    let before = state(&engine_lock(&shared));
    for line in [
        "s",
        "+s",
        "i",
        "x",
        "j",
        "z",
        "\\get_vfo_info VFOA",
        "\\get_vfo_info VFOB",
        "\\get_rig_info",
        "+\\get_rig_info",
        "\\get_vfo_list",
        "M ?",
        "V ?",
        "l ?",
        "l STRENGTH",
        "l SWR",
        "+l RFPOWER_METER_WATTS",
        "+f +m +v +t",
        ";f;m;s",
        "\\dump_state",
        "+\\dump_state",
        "+\\get_lock_mode",
        "+\\chk_vfo",
    ] {
        let _ = ask(&rig, line);
        assert_eq!(state(&engine_lock(&shared)), before, "{line:?}");
    }
}

/// P2 AT THE ENGINE: a key asked for in the extended protocol meets the same gates as `T 1`: with
/// transmit off it is refused, and the refusal is the plain one in the extended shape.
#[test]
fn a_prefixed_key_meets_the_same_transmit_gates() {
    let shared = engine();
    let rig = EngineRig::new(shared.clone());
    assert_eq!(ask(&rig, "T 1"), "RPRT -1\n");
    assert_eq!(ask(&rig, "+T 1"), "set_ptt: 1\nRPRT -1\n");
    assert_eq!(ask(&rig, "f T 1"), "14074000\nRPRT -1\n");
    assert!(!engine_lock(&shared).on_air());
}

/// The broker for a recording session: `cargo test --features radio --lib
/// serve_the_cat_broker_for_a_recording_session -- --ignored` serves this file's engine on
/// 127.0.0.1:`NEXUS_RECORD_PORT` (14532 by default, never the shared 4532) for
/// `NEXUS_RECORD_SECS` seconds (120), for a real client to talk to while its wire trace is
/// captured into a `.session` file.
#[test]
#[ignore = "a recording aid, run by hand"]
fn serve_the_cat_broker_for_a_recording_session() {
    let port: u16 = std::env::var("NEXUS_RECORD_PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(14532);
    let secs: u64 = std::env::var("NEXUS_RECORD_SECS")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(120);
    let backend: Arc<dyn RigBackend> = Arc::new(EngineRig::new(engine()));
    let listener = std::net::TcpListener::bind(("127.0.0.1", port)).unwrap();
    std::thread::spawn(move || tempo_audio::rigctld_server::serve(listener, backend));
    eprintln!("RECORDING BROKER READY on 127.0.0.1:{port}");
    std::thread::sleep(std::time::Duration::from_secs(secs));
}

/// What the user guide tells a FreeDV 3 operator, which is USB on every band: on 40 m the Phone
/// screen on AUTO is LSB and refuses the program's USB; with USB picked there it is granted, stays
/// through a retune within the band, and ends with a band change. 60 m and 20 m need no pick, and
/// the data mode is refused either way.
///
/// This is today's behaviour, written down for the guide's FreeDV page, not a safety rule: if it is
/// changed on purpose, change this test and that page together.
#[test]
fn a_programs_usb_below_10_mhz_in_phone_needs_the_phone_screens_usb_pick() {
    let shared: SharedEngine = Arc::new(std::sync::Mutex::new(
        tempo_app::engine::Engine::with_settings(Settings {
            operating_mode: OperatingMode::Phone,
            band: "40m".into(),
            dial_mhz: 7.174,
            sideband: "LSB".into(),
            ..Settings::default()
        }),
    ));
    let rig = EngineRig::new(shared.clone());
    let side = |rig: &EngineRig| ask(rig, "m").lines().next().unwrap().to_string();
    assert_eq!(ask(&rig, "M USB 0"), "RPRT -1\n", "AUTO");
    assert_eq!(side(&rig), "LSB");

    engine_lock(&shared).request_sideband_override(Some("USB"));
    assert_eq!(ask(&rig, "M USB 0"), "RPRT 0\n", "USB picked");
    assert_eq!(ask(&rig, "M PKTUSB 0"), "RPRT -1\n");
    assert_eq!(ask(&rig, "F 7194000"), "RPRT 0\n");
    assert_eq!(side(&rig), "USB", "still, elsewhere on the band");

    assert_eq!(ask(&rig, "F 3640000"), "RPRT 0\n");
    assert_eq!(side(&rig), "LSB", "the pick ended with the band");
    assert_eq!(ask(&rig, "M USB 0"), "RPRT -1\n");
    for hz in ["5403500", "14236000"] {
        assert_eq!(ask(&rig, &format!("F {hz}")), "RPRT 0\n");
        assert_eq!(ask(&rig, "M USB 0"), "RPRT 0\n", "{hz}");
        assert_eq!(side(&rig), "USB", "{hz}");
    }
}
