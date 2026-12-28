//! Exercise the actual TCP write boundary with an isolated loopback CAT peer.
use super::*;
use std::io::{BufRead, BufReader};
use std::net::TcpListener;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use tempo_app::remote_control::{Completion, Evidence, Outcome, Reason, Revocation};

use super::remote::{Position, Retune};

#[path = "rig_dsp_tests.rs"]
mod dsp_tests;
#[path = "rig_filter_tests.rs"]
mod filter_tests;
#[path = "rig_fm_tests.rs"]
mod fm_tests;
#[path = "rig_handoff_tests.rs"]
mod handoff_tests;
#[path = "rig_level_tests.rs"]
mod level_tests;
#[path = "rig_plain_word_tests.rs"]
mod plain_word_tests;
#[path = "rig_release_tests.rs"]
mod release_tests;

#[test]
fn idle_position_reads_the_owned_connection_without_reasserting_any_setting() {
    let first_read = Arc::new(Mutex::new(None));
    let observed = first_read.clone();
    let peer = retuning_peer(7_142_000, "LSB", move |line, _| {
        if line == "f" {
            *observed.lock().unwrap() = Some(std::time::Instant::now());
        }
        None
    });
    let mut rig = Rig::rigctld(&peer.address);
    let (permission, completion) = permission(&Revocation::default(), &Revocation::default());
    let started = std::time::Instant::now();
    let read = rig.remote_idle_position(&permission).unwrap();
    assert_eq!(read.position(), &Position::new(7_142_000, "LSB").unwrap());
    assert!(read.sampled_at() >= started);
    assert!(read.sampled_at() <= first_read.lock().unwrap().unwrap());
    assert_eq!(completion.outcome(), Outcome::Pending);
    assert_eq!(*peer.lines.lock().unwrap(), ["f", "m", "t", "s"]);
    // A read is not an attempted mutation: later refusal must stay Rejected.
    permission.refuse(Reason::ContextChanged);
    assert_eq!(
        completion.outcome(),
        Outcome::Rejected {
            reason: Reason::ContextChanged
        }
    );
}

#[test]
fn idle_position_refuses_keyed_split_and_unavailable_readings_without_writes() {
    for (command, reply, reason) in [
        ("f", "RPRT -1\n", Reason::ReadingUnavailable),
        ("m", "RPRT -1\n", Reason::ReadingUnavailable),
        ("t", "1\n", Reason::StationBusy),
        ("t", "RPRT -1\n", Reason::ReadingUnavailable),
        ("s", "1\nVFOB\n", Reason::StationBusy),
        ("s", "RPRT -1\n", Reason::ReadingUnavailable),
    ] {
        let peer = retuning_peer(7_142_000, "LSB", move |line, _| {
            (line == command).then(|| reply.into())
        });
        let mut rig = Rig::rigctld(&peer.address);
        let (permission, completion) = permission(&Revocation::default(), &Revocation::default());
        assert_eq!(rig.remote_idle_position(&permission).unwrap_err(), reason);
        let lines = peer.lines.lock().unwrap();
        assert!(
            lines.iter().any(|line| line == command),
            "failure probe reached the peer"
        );
        assert!(lines
            .iter()
            .all(|line| ["f", "m", "t", "s"].contains(&line.as_str())));
        assert_eq!(completion.outcome(), Outcome::Rejected { reason });
    }
}

#[test]
fn idle_position_checks_revocation_after_each_read_and_never_revives() {
    for command in ["f", "m", "t", "s"] {
        for revoke_native in [false, true] {
            let authority = Arc::new(Revocation::default());
            let native = Arc::new(Revocation::default());
            let revoked = if revoke_native {
                native.clone()
            } else {
                authority.clone()
            };
            let peer = retuning_peer(7_142_000, "LSB", move |line, _| {
                if line == command {
                    revoked.revoke();
                }
                None
            });
            let mut rig = Rig::rigctld(&peer.address);
            let (permission, completion) = permission(&authority, &native);
            let reason = if revoke_native {
                Reason::ContextChanged
            } else {
                Reason::AuthorityExpired
            };
            assert_eq!(rig.remote_idle_position(&permission).unwrap_err(), reason);
            let first = peer.lines.lock().unwrap().clone();
            assert_eq!(first.last().map(String::as_str), Some(command));
            assert_eq!(completion.outcome(), Outcome::Rejected { reason });
            // New browser/native permits cannot revive this request.
            let deadline = std::time::Instant::now() + Duration::from_secs(5);
            assert!(authority.permit(deadline).is_some());
            assert!(native.permit(deadline).is_some());
            assert_eq!(rig.remote_idle_position(&permission).unwrap_err(), reason);
            assert_eq!(*peer.lines.lock().unwrap(), first);
        }
    }
}

#[test]
fn idle_position_rejects_missing_control_or_native_keyed_belief_before_io() {
    let peer = retuning_peer(7_142_000, "LSB", |_, _| None);
    let mut rig = Rig::rigctld(&peer.address);
    rig.keyed = true;
    let (permission, _) = permission(&Revocation::default(), &Revocation::default());
    assert_eq!(
        rig.remote_idle_position(&permission).unwrap_err(),
        Reason::StationBusy
    );
    assert!(peer.lines.lock().unwrap().is_empty());
    let (permission, _) = self::permission(&Revocation::default(), &Revocation::default());
    assert_eq!(
        Rig::vox().remote_idle_position(&permission).unwrap_err(),
        Reason::HardwareUnavailable
    );
}

#[test]
fn idle_position_refusal_preserves_uncertainty_from_an_earlier_write() {
    let peer = retuning_peer(7_142_000, "LSB", |line, _| {
        (line == "s").then(|| "1\nVFOB\n".into())
    });
    let mut rig = Rig::rigctld(&peer.address);
    let (permission, completion) = permission(&Revocation::default(), &Revocation::default());
    permission.begin_write(std::time::Instant::now()).unwrap();
    assert_eq!(
        rig.remote_idle_position(&permission).unwrap_err(),
        Reason::StationBusy
    );
    assert_eq!(
        completion.outcome(),
        Outcome::Unknown {
            reason: Reason::HardwareUnconfirmed
        }
    );
    assert_eq!(*peer.lines.lock().unwrap(), ["f", "m", "t", "s"]);
}

/// A reply that closes the connection instead of answering ([`Peer`]).
pub(crate) const PEER_CLOSES: &str = "\u{4}close";
/// A reply that resets the connection instead of answering ([`Peer`]).
pub(crate) const PEER_RESETS: &str = "\u{4}reset";

pub(crate) struct Peer {
    pub(crate) address: String,
    pub(crate) lines: Arc<Mutex<Vec<String>>>,
    stop: Arc<AtomicBool>,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl Peer {
    fn new(reply: impl Fn(&str) -> String + Send + 'static) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let address = listener.local_addr().unwrap().to_string();
        let lines = Arc::new(Mutex::new(Vec::new()));
        let stop = Arc::new(AtomicBool::new(false));
        let (observed, finished) = (lines.clone(), stop.clone());
        let thread = std::thread::spawn(move || {
            while !finished.load(Ordering::SeqCst) {
                let Ok((socket, _)) = listener.accept() else {
                    std::thread::sleep(Duration::from_millis(2));
                    continue;
                };
                socket
                    .set_read_timeout(Some(Duration::from_millis(20)))
                    .unwrap();
                let mut socket = BufReader::new(socket);
                // ⚠️ OUTSIDE THE LOOP, AND THAT IS THE WHOLE FIX. `read_line` APPENDS what it
                // has already consumed from the socket before it returns a timeout, so a
                // command split across the 20 ms read window above left its first half in here
                // — and while this was declared inside the loop, the retry dropped it. The tail
                // was then parsed as a whole command, this peer answered `RPRT -1` to a
                // fragment, and the client's read came back empty as
                // `Reason::ReadingUnavailable`, for whichever verb happened to be cut. That is
                // why the failing member moved from run to run while the reason held.
                let mut line = String::new();
                while !finished.load(Ordering::SeqCst) {
                    match socket.read_line(&mut line) {
                        Ok(0) => break,
                        Ok(_) => {
                            observed.lock().unwrap().push(line.trim_end().to_string());
                            let answer = reply(line.trim_end());
                            // Only a COMPLETE command is consumed; a retry above keeps its half.
                            line.clear();
                            // The connection closed under the command (the client reads EOF),
                            // or reset (a close with no linger sends RST).
                            if answer == PEER_CLOSES {
                                break;
                            }
                            if answer == PEER_RESETS {
                                let _ = socket2::SockRef::from(socket.get_ref())
                                    .set_linger(Some(Duration::ZERO));
                                break;
                            }
                            if socket.get_mut().write_all(answer.as_bytes()).is_err() {
                                break;
                            }
                        }
                        Err(e) if read_should_retry(e.kind()) => continue,
                        Err(_) => break,
                    }
                }
            }
        });
        Self {
            address,
            lines,
            stop,
            thread: Some(thread),
        }
    }

    fn healthy() -> Self {
        Self::new(|line| match line {
            "f" => "7074000\n".into(),
            "m" => "PKTUSB\n2400\n".into(),
            _ => "RPRT 0\n".into(),
        })
    }
}

impl Drop for Peer {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        self.thread.take().unwrap().join().unwrap();
    }
}

pub(crate) fn permission(
    authority: &Revocation,
    native: &Revocation,
) -> (WritePermission, Completion) {
    let deadline = std::time::Instant::now() + Duration::from_secs(5);
    let authority = authority.permit(deadline).unwrap();
    let completion = Completion::guarded(authority.clone());
    (
        WritePermission::new(
            authority,
            native.permit(deadline).unwrap(),
            completion.clone(),
        ),
        completion,
    )
}

pub(crate) struct RadioState {
    pub(crate) dial: u64,
    pub(crate) mode: String,
    pub(crate) keyed: bool,
    pub(crate) band_stack: bool,
}

pub(crate) fn retuning_peer(
    dial: u64,
    mode: &str,
    intercept: impl Fn(&str, &mut RadioState) -> Option<String> + Send + 'static,
) -> Peer {
    let state = Mutex::new(RadioState {
        dial,
        mode: mode.into(),
        keyed: false,
        band_stack: false,
    });
    Peer::new(move |line| {
        let mut state = state.lock().unwrap();
        if let Some(reply) = intercept(line, &mut state) {
            return reply;
        }
        match line {
            "f" => format!("{}\n", state.dial),
            "m" => format!("{}\n2400\n", state.mode),
            "t" => format!("{}\n", u8::from(state.keyed)),
            "s" => "0\nVFOB\n".into(),
            // A radio that is not in split takes split off, as any rigctld answers it.
            "S 0 VFOA" => "RPRT 0\n".into(),
            "T 0" => {
                state.keyed = false;
                "RPRT 0\n".into()
            }
            _ if line.starts_with("M ") => {
                let mode = line.split_whitespace().nth(1).unwrap();
                if mode != state.mode {
                    // A mode change reinterprets the dial on pitch-offset rigs.
                    state.dial += 650;
                }
                state.mode = mode.into();
                "RPRT 0\n".into()
            }
            _ if line.starts_with("F ") => {
                let dial = line[2..].parse().unwrap();
                if state.band_stack && !tuning::same_named_band(state.dial, dial) {
                    state.mode = "CW".into();
                }
                state.dial = dial;
                "RPRT 0\n".into()
            }
            _ => "RPRT -1\n".into(),
        }
    })
}

/// An IC-746PRO behind Hamlib, as a `retuning_peer` answer: a DATA mode goes out, and reads back, as
/// its plain one, and the radio takes its DATA flag sent raw.
pub(crate) fn plain_reading(line: &str, state: &mut RadioState) -> Option<String> {
    if line.starts_with("+\\send_raw") {
        return Some("send_raw:\nSend raw answer: 0xfe 0xfe 0xe0 0x66 0xfb 0xfd\nRPRT 0\n".into());
    }
    let word = line.strip_prefix("M PKT")?.split(' ').next()?;
    state.mode = word.into();
    Some("RPRT 0\n".into())
}

pub(crate) fn filtering_peer(
    dial: u64,
    mode: &str,
    width: u32,
    intercept: impl Fn(&str, &mut RadioState, &std::sync::atomic::AtomicU32) -> Option<String>
        + Send
        + 'static,
) -> Peer {
    let width = std::sync::atomic::AtomicU32::new(width);
    retuning_peer(dial, mode, move |line, state| {
        if let Some(reply) = intercept(line, state, &width) {
            return Some(reply);
        }
        if line == "m" {
            return Some(format!(
                "{}\n{}\n",
                state.mode,
                width.load(Ordering::SeqCst)
            ));
        }
        if line.starts_with("M ") {
            if let Some(next) = line
                .split_whitespace()
                .nth(2)
                .and_then(|n| n.parse::<u32>().ok())
            {
                width.store(next, Ordering::SeqCst);
            }
        }
        None
    })
}

pub(crate) fn dsp_peer(
    mode: &str,
    initial: u8,
    intercept: impl Fn(&str, &mut RadioState) -> Option<String> + Send + 'static,
) -> Peer {
    let value = std::sync::atomic::AtomicU8::new(initial);
    retuning_peer(14_074_000, mode, move |line, state| {
        if let Some(reply) = intercept(line, state) {
            return Some(reply);
        }
        if ["u NB", "u NR", "u ANF", "u MN", "l AGC"].contains(&line) {
            return Some(format!("{}\n", value.load(Ordering::SeqCst)));
        }
        if ["U NB ", "U NR ", "U ANF ", "U MN ", "L AGC "]
            .iter()
            .any(|prefix| line.starts_with(prefix))
        {
            value.store(
                line.split_whitespace().last().unwrap().parse().unwrap(),
                Ordering::SeqCst,
            );
            return Some("RPRT 0\n".into());
        }
        None
    })
}

pub(crate) fn dsp_writes(peer: &Peer) -> Vec<String> {
    peer.lines
        .lock()
        .unwrap()
        .iter()
        .filter(|s| {
            ["M ", "F ", "T ", "L ", "U "]
                .iter()
                .any(|prefix| s.starts_with(prefix))
        })
        .cloned()
        .collect()
}

fn retune(from: (u64, &str), to: (u64, &str)) -> Retune {
    Retune::new(
        Position::new(from.0, from.1).unwrap(),
        Position::new(to.0, to.1).unwrap(),
    )
}

pub(crate) fn writes(peer: &Peer) -> Vec<String> {
    peer.lines
        .lock()
        .unwrap()
        .iter()
        .filter(|s| {
            s.starts_with("M ") || s.starts_with("F ") || s.starts_with("T ") || s.starts_with("L ")
        })
        .cloned()
        .collect()
}

pub(crate) fn power_peer(initial: f32) -> Peer {
    let power = Mutex::new(initial);
    retuning_peer(14_074_000, "USB", move |line, _| {
        let mut power = power.lock().unwrap();
        if line == "l RFPOWER" {
            return Some(format!("{power}\n"));
        }
        if let Some(value) = line.strip_prefix("L RFPOWER ") {
            *power = value.parse().unwrap();
            return Some("RPRT 0\n".into());
        }
        None
    })
}

#[test]
fn a_mode_power_ceiling_is_confirmed_after_retune_and_never_raises_an_existing_lower_level() {
    for before in [0.8, 0.2] {
        let peer = power_peer(before);
        let mut rig = Rig::rigctld(&peer.address);
        let (permit, receipt) = permission(&Revocation::default(), &Revocation::default());
        let target = retune((14_074_000, "USB"), (14_080_000, "PKTUSB"))
            .with_power_limit(0.4)
            .unwrap();
        let read = rig.remote_retune(target, &permit).unwrap();
        assert_eq!(read.power(), Some(before.min(0.4)));
        let mut expected = vec!["M PKTUSB -1", "F 14080000"];
        if before > 0.4 {
            expected.push("L RFPOWER 0.400");
        }
        assert_eq!(writes(&peer), expected);
        assert_eq!(receipt.outcome(), Outcome::Pending);
    }
}

#[test]
fn unreadable_power_refuses_a_capped_mode_before_any_cat_write() {
    for reply in ["RPRT -1\n", "NaN\n", "-0.1\n", "1.1\n"] {
        let peer = retuning_peer(14_074_000, "USB", move |line, _| {
            (line == "l RFPOWER").then(|| reply.into())
        });
        let mut rig = Rig::rigctld(&peer.address);
        let (permit, receipt) = permission(&Revocation::default(), &Revocation::default());
        let target = retune((14_074_000, "USB"), (14_080_000, "PKTUSB"))
            .with_power_limit(0.4)
            .unwrap();
        assert!(matches!(
            rig.remote_retune(target, &permit),
            Err(Reason::ReadingUnavailable)
        ));
        assert!(writes(&peer).is_empty());
        assert!(matches!(receipt.outcome(), Outcome::Rejected { .. }));
    }
}

#[test]
fn refused_or_unconfirmed_power_keeps_a_mode_transaction_unknown() {
    for reply in ["RPRT -1\n", "RPRT 0\n"] {
        let peer = retuning_peer(14_074_000, "USB", move |line, _| {
            if line == "l RFPOWER" {
                Some("0.8\n".into())
            } else {
                line.starts_with("L RFPOWER ").then(|| reply.into())
            }
        });
        let mut rig = Rig::rigctld(&peer.address);
        let (permit, receipt) = permission(&Revocation::default(), &Revocation::default());
        let target = retune((14_074_000, "USB"), (14_080_000, "PKTUSB"))
            .with_power_limit(0.4)
            .unwrap();
        assert!(matches!(
            rig.remote_retune(target, &permit),
            Err(Reason::HardwareUnconfirmed)
        ));
        assert!(matches!(receipt.outcome(), Outcome::Unknown { .. }));
        assert_eq!(
            writes(&peer),
            ["M PKTUSB -1", "F 14080000", "L RFPOWER 0.400"]
        );
    }
}

#[test]
fn authority_lost_during_the_last_power_read_prevents_the_power_write() {
    let authority = Arc::new(Revocation::default());
    let cancel = authority.clone();
    let reads = std::sync::atomic::AtomicUsize::new(0);
    let peer = retuning_peer(14_074_000, "USB", move |line, _| {
        if line == "l RFPOWER" {
            if reads.fetch_add(1, Ordering::SeqCst) == 1 {
                cancel.revoke();
            }
            Some("0.8\n".into())
        } else {
            None
        }
    });
    let mut rig = Rig::rigctld(&peer.address);
    let (permit, receipt) = permission(&authority, &Revocation::default());
    let target = retune((14_074_000, "USB"), (14_080_000, "PKTUSB"))
        .with_power_limit(0.4)
        .unwrap();
    assert!(matches!(
        rig.remote_retune(target, &permit),
        Err(Reason::AuthorityExpired)
    ));
    assert_eq!(writes(&peer), ["M PKTUSB -1", "F 14080000"]);
    assert!(matches!(receipt.outcome(), Outcome::Unknown { .. }));
}

#[test]
fn remote_retune_preserves_mode_before_dial_and_requires_a_separate_station_commit() {
    let peer = retuning_peer(14_240_000, "USB", |_, _| None);
    let mut rig = Rig::rigctld(&peer.address);
    let (permission, completion) = permission(&Revocation::default(), &Revocation::default());
    let observed = rig
        .remote_retune(retune((14_240_000, "USB"), (14_030_000, "CW")), &permission)
        .unwrap();
    assert_eq!(observed.position().dial_hz(), 14_030_000);
    assert_eq!(observed.position().mode(), "CW");
    assert_eq!(writes(&peer), ["M CW -1", "F 14030000"]);
    assert_eq!(completion.outcome(), Outcome::Pending);
    completion.finish(Outcome::Applied {
        evidence: Evidence::RadioReadback,
    });
    assert!(rig
        .remote_retune(retune((14_030_000, "CW"), (14_240_000, "USB")), &permission,)
        .is_err());
    assert_eq!(writes(&peer), ["M CW -1", "F 14030000"]);
}

#[test]
fn remote_retune_requires_fresh_simplex_before_writing() {
    for split in ["1\nVFOB\n", "RPRT -1\n"] {
        let peer = retuning_peer(14_074_000, "PKTUSB", move |line, _| {
            (line == "s").then(|| split.to_string())
        });
        let mut rig = Rig::rigctld(&peer.address);
        let (permission, completion) = permission(&Revocation::default(), &Revocation::default());
        assert!(rig
            .remote_retune(
                retune((14_074_000, "PKTUSB"), (7_074_000, "PKTUSB")),
                &permission
            )
            .is_err());
        assert!(writes(&peer).is_empty());
        assert!(matches!(completion.outcome(), Outcome::Rejected { .. }));
    }
}

#[test]
fn same_dial_mode_changes_still_restore_the_pitch_shifted_dial() {
    let peer = retuning_peer(14_030_000, "USB", |_, _| None);
    let mut rig = Rig::rigctld(&peer.address);
    let (permission, _) = permission(&Revocation::default(), &Revocation::default());
    rig.remote_retune(retune((14_030_000, "USB"), (14_030_000, "CW")), &permission)
        .unwrap();
    assert_eq!(writes(&peer), ["M CW -1", "F 14030000"]);
    assert_eq!(rig.read_freq().unwrap(), 14_030_000);
}

#[test]
fn remote_retune_uses_native_filter_policy_and_corrects_band_stacking_once() {
    for (dial, expected) in [
        (14_090_000, vec!["M PKTUSB -1", "F 14090000"]),
        (
            21_074_000,
            vec!["M PKTUSB -1", "F 21074000", "M PKTUSB -1", "F 21074000"],
        ),
    ] {
        let peer = retuning_peer(14_074_000, "PKTUSB", |_, state| {
            state.band_stack = true;
            None
        });
        let mut rig = Rig::rigctld(&peer.address);
        let (permission, completion) = permission(&Revocation::default(), &Revocation::default());
        let observed = rig
            .remote_retune(
                retune((14_074_000, "PKTUSB"), (dial, "PKTUSB")),
                &permission,
            )
            .unwrap();
        assert_eq!(writes(&peer), expected);
        assert_eq!(observed.position().dial_hz(), dial);
        assert_eq!(observed.position().mode(), "PKTUSB");
        assert_eq!(completion.outcome(), Outcome::Pending);
    }
}

/// FM-D picked from Remote must reach a Hamlib Icom as FM-D, as it does from the shack: Hamlib
/// sends `M PKTFM -1` to an Icom without the DATA byte (plain FM), `M PKTFM 0` with it. Every
/// Remote mode write is covered: a mode change, an in-band dial move and the band-stack
/// correction after a band change.
#[test]
fn remote_pktfm_to_a_hamlib_icom_carries_width_0_and_nothing_else_moves() {
    let run = |model: u32, from: (u64, &str), to: (u64, &str)| {
        let peer = retuning_peer(from.0, from.1, |_, state| {
            state.band_stack = true;
            None
        });
        let mut rig = Rig::rigctld(&peer.address);
        rig.set_hamlib_model(model);
        let (permission, _) = permission(&Revocation::default(), &Revocation::default());
        rig.remote_retune(retune(from, to), &permission).unwrap();
        writes(&peer)
            .into_iter()
            .filter(|w| w.starts_with("M "))
            .collect::<Vec<_>>()
    };
    for model in [3081, 3070, 3085, 3090, 3073] {
        assert_eq!(
            run(model, (144_390_000, "FM"), (144_390_000, "PKTFM")),
            ["M PKTFM 0"],
            "{model}: FM to FM-D"
        );
        assert_eq!(
            run(model, (144_390_000, "PKTFM"), (144_800_000, "PKTFM")),
            ["M PKTFM 0"],
            "{model}: an in-band dial move"
        );
        assert_eq!(
            run(model, (144_390_000, "PKTFM"), (432_500_000, "PKTFM")),
            ["M PKTFM 0", "M PKTFM 0"],
            "{model}: a band change and its band-stack correction"
        );
        // Control: every other mode keeps its width on the same radio.
        for (from, to, want) in [
            ("PKTFM", "FM", "M FM -1"),
            ("FM", "PKTUSB", "M PKTUSB -1"),
            ("FM", "USB", "M USB -1"),
            ("FM", "AM", "M AM 6000"),
        ] {
            assert_eq!(
                run(model, (144_390_000, from), (144_390_000, to)),
                [want],
                "{model}: {to}"
            );
        }
    }
    // Control: the FT-991A, other makes and a link with no model keep -1 for FM-D.
    for model in [1035, 2014, 0] {
        assert_eq!(
            run(model, (144_390_000, "FM"), (144_390_000, "PKTFM")),
            ["M PKTFM -1"],
            "{model}"
        );
    }
}

#[test]
fn changed_or_unavailable_preconditions_refuse_all_remote_writes() {
    for failure in ["frequency", "mode", "keyed", "missingPtt", "missingMode"] {
        let peer = retuning_peer(14_074_000, "PKTUSB", move |line, state| match failure {
            "frequency" => {
                state.dial = 14_080_000;
                None
            }
            "mode" => {
                state.mode = "USB".into();
                None
            }
            "keyed" => {
                state.keyed = true;
                None
            }
            "missingPtt" if line == "t" => Some("RPRT -1\n".into()),
            "missingMode" if line == "m" => Some("RPRT -1\n".into()),
            _ => None,
        });
        let mut rig = Rig::rigctld(&peer.address);
        let (permission, completion) = permission(&Revocation::default(), &Revocation::default());
        assert!(rig
            .remote_retune(
                retune((14_074_000, "PKTUSB"), (14_240_000, "USB")),
                &permission,
            )
            .is_err());
        assert!(matches!(completion.outcome(), Outcome::Rejected { .. }));
        assert!(writes(&peer).is_empty(), "{failure}");
        // The refusal is scoped to Remote; local CAT and unconditional unkey
        // still pass through the actual socket.
        rig.ptt(false).unwrap();
        rig.set_freq(14_090_000).unwrap();
        assert_eq!(writes(&peer), ["T 0", "F 14090000"]);
    }
}

#[test]
fn an_accepted_mode_that_is_not_reported_never_receives_a_dial_write() {
    let peer = retuning_peer(14_240_000, "USB", |line, _| {
        line.starts_with("M ").then(|| "RPRT 0\n".into())
    });
    let mut rig = Rig::rigctld(&peer.address);
    let (permission, completion) = permission(&Revocation::default(), &Revocation::default());
    assert!(rig
        .remote_retune(retune((14_240_000, "USB"), (14_030_000, "CW")), &permission,)
        .is_err());
    assert_eq!(writes(&peer), ["M CW -1"]);
    assert!(matches!(completion.outcome(), Outcome::Unknown { .. }));
}

#[test]
fn a_same_band_mode_discrepancy_does_not_trigger_band_stack_correction() {
    let peer = retuning_peer(14_074_000, "PKTUSB", |line, state| {
        if line.starts_with("F ") {
            state.mode = "USB".into();
        }
        None
    });
    let mut rig = Rig::rigctld(&peer.address);
    let (permission, completion) = permission(&Revocation::default(), &Revocation::default());
    assert!(rig
        .remote_retune(
            retune((14_074_000, "PKTUSB"), (14_090_000, "PKTUSB")),
            &permission,
        )
        .is_err());
    assert_eq!(writes(&peer), ["M PKTUSB -1", "F 14090000"]);
    assert!(matches!(completion.outcome(), Outcome::Unknown { .. }));
}

#[test]
fn context_loss_after_a_mode_write_forbids_the_next_dial_write() {
    for cancel_authority in [true, false] {
        let authority = Arc::new(Revocation::default());
        let native = Arc::new(Revocation::default());
        let changed = if cancel_authority {
            authority.clone()
        } else {
            native.clone()
        };
        let peer = retuning_peer(14_240_000, "USB", move |line, _| {
            if line.starts_with("M ") {
                changed.revoke();
            }
            None
        });
        let mut rig = Rig::rigctld(&peer.address);
        let (permission, completion) = permission(&authority, &native);
        assert!(rig
            .remote_retune(retune((14_240_000, "USB"), (14_030_000, "CW")), &permission,)
            .is_err());
        assert_eq!(writes(&peer), ["M CW -1"]);
        assert!(matches!(completion.outcome(), Outcome::Unknown { .. }));
        rig.ptt(false).unwrap();
        assert_eq!(writes(&peer), ["M CW -1", "T 0"]);
    }
}

#[test]
fn final_readback_after_authority_loss_cannot_become_success() {
    let authority = Arc::new(Revocation::default());
    let changed = authority.clone();
    let peer = retuning_peer(14_240_000, "USB", move |line, state| {
        if line == "f" && state.dial == 14_030_000 {
            changed.revoke();
        }
        None
    });
    let mut rig = Rig::rigctld(&peer.address);
    let (permission, completion) = permission(&authority, &Revocation::default());
    assert!(rig
        .remote_retune(retune((14_240_000, "USB"), (14_030_000, "CW")), &permission,)
        .is_err());
    assert_eq!(writes(&peer), ["M CW -1", "F 14030000"]);
    assert!(matches!(completion.outcome(), Outcome::Unknown { .. }));
}

#[test]
fn a_refused_or_ignored_frequency_stays_unknown_without_retry() {
    for reply in ["RPRT -1\n", "RPRT 0\n"] {
        let peer = retuning_peer(14_074_000, "PKTUSB", move |line, _| {
            line.starts_with("F ").then(|| reply.into())
        });
        let mut rig = Rig::rigctld(&peer.address);
        let (permission, completion) = permission(&Revocation::default(), &Revocation::default());
        assert!(rig
            .remote_retune(
                retune((14_074_000, "PKTUSB"), (14_090_000, "PKTUSB")),
                &permission,
            )
            .is_err());
        assert_eq!(writes(&peer), ["M PKTUSB -1", "F 14090000"]);
        assert!(matches!(completion.outcome(), Outcome::Unknown { .. }));
        assert_eq!(rig.read_freq().unwrap(), 14_074_000);
    }
}

#[test]
fn bad_band_cross_readback_cannot_trigger_blind_or_repeated_corrections() {
    for failure in ["noise", "ignoredCorrection"] {
        let peer = retuning_peer(14_074_000, "PKTUSB", move |line, state| {
            state.band_stack = true;
            if failure == "noise" && state.dial == 21_074_000 && line == "m" {
                return Some("not a mode\n".into());
            }
            if failure == "ignoredCorrection" && state.mode == "CW" && line.starts_with("M ") {
                return Some("RPRT 0\n".into());
            }
            None
        });
        let mut rig = Rig::rigctld(&peer.address);
        let (permission, completion) = permission(&Revocation::default(), &Revocation::default());
        assert!(rig
            .remote_retune(
                retune((14_074_000, "PKTUSB"), (21_074_000, "PKTUSB")),
                &permission,
            )
            .is_err());
        assert_eq!(
            writes(&peer),
            if failure == "noise" {
                vec!["M PKTUSB -1", "F 21074000"]
            } else {
                vec!["M PKTUSB -1", "F 21074000", "M PKTUSB -1"]
            }
        );
        assert!(matches!(completion.outcome(), Outcome::Unknown { .. }));
    }
}

#[test]
fn expired_or_cancelled_retunes_cannot_write_and_fresh_local_control_still_works() {
    let peer = retuning_peer(14_074_000, "PKTUSB", |_, _| None);
    let mut rig = Rig::rigctld(&peer.address);
    let authority = Revocation::default();
    let native = Arc::new(Revocation::default());
    let expired = authority.permit(std::time::Instant::now()).unwrap();
    let completion = Completion::guarded(expired.clone());
    let stale = WritePermission::new(expired.clone(), expired, completion.clone());
    assert!(rig
        .remote_retune(
            retune((14_074_000, "PKTUSB"), (14_090_000, "PKTUSB")),
            &stale,
        )
        .is_err());
    assert!(peer.lines.lock().unwrap().is_empty());
    assert_eq!(
        completion.outcome(),
        Outcome::Rejected {
            reason: Reason::AuthorityExpired
        }
    );

    let (permission, completion) = permission(&authority, &native);
    let changed = native.clone();
    rig.before_remote_write = Some(Box::new(move || changed.revoke()));
    assert!(rig
        .remote_retune(
            retune((14_074_000, "PKTUSB"), (14_090_000, "PKTUSB")),
            &permission,
        )
        .is_err());
    assert!(writes(&peer).is_empty());
    assert_eq!(
        completion.outcome(),
        Outcome::Rejected {
            reason: Reason::ContextChanged
        }
    );
    rig.set_freq(14_090_000).unwrap();
    assert_eq!(rig.read_freq().unwrap(), 14_090_000);
    assert_eq!(writes(&peer), ["F 14090000"]);
}

#[test]
fn an_unchanged_mode_and_dial_reasserts_mode_without_rewriting_frequency() {
    let peer = retuning_peer(14_074_000, "PKTUSB", |_, _| None);
    let mut rig = Rig::rigctld(&peer.address);
    let (permission, completion) = permission(&Revocation::default(), &Revocation::default());
    rig.remote_retune(
        retune((14_074_000, "PKTUSB"), (14_074_000, "PKTUSB")),
        &permission,
    )
    .unwrap();
    assert_eq!(writes(&peer), ["M PKTUSB -1"]);
    assert_eq!(completion.outcome(), Outcome::Pending);
    for (hz, mode) in [
        (0, "USB"),
        (14_074_000, "USB\nT 1"),
        (14_074_000, "futureMode"),
    ] {
        assert_eq!(Position::new(hz, mode).unwrap_err(), Reason::InvalidAction);
    }
}

#[test]
fn remote_cat_uses_the_existing_codec_but_an_ack_is_not_a_completion() {
    let peer = Peer::healthy();
    let mut rig = Rig::rigctld(&peer.address);
    let (permission, completion) = permission(&Revocation::default(), &Revocation::default());
    rig.remote_set_mode("PKTUSB", -1, &permission).unwrap();
    rig.remote_set_freq(7_074_000, &permission).unwrap();
    assert_eq!(completion.outcome(), Outcome::Pending);
    assert_eq!(rig.read_freq().unwrap(), 7_074_000);
    assert_eq!(
        *peer.lines.lock().unwrap(),
        ["M PKTUSB -1", "F 7074000", "f"]
    );
    completion.finish(Outcome::Applied {
        evidence: Evidence::RadioReadback,
    });
    assert!(
        rig.remote_set_freq(14_074_000, &permission).is_err(),
        "a terminal operation cannot write again"
    );
    rig.ptt(false).unwrap();
    assert_eq!(peer.lines.lock().unwrap().last().unwrap(), "T 0");
}

#[test]
fn revocation_after_connection_and_stale_reply_drain_stops_the_actual_write() {
    for source in ["authority", "native"] {
        let peer = Peer::healthy();
        let mut rig = Rig::rigctld(&peer.address);
        let authority = Arc::new(Revocation::default());
        let native = Arc::new(Revocation::default());
        let (permission, completion) = permission(&authority, &native);
        let changed = if source == "authority" {
            authority
        } else {
            native
        };
        rig.before_remote_write = Some(Box::new(move || changed.revoke()));
        rig.keyed = true; // a lost link must not erase the native unkey obligation
        assert_eq!(
            rig.remote_set_freq(7_074_000, &permission)
                .unwrap_err()
                .kind(),
            std::io::ErrorKind::PermissionDenied
        );
        assert!(matches!(completion.outcome(), Outcome::Rejected { .. }));
        assert!(rig.keyed);
        rig.ptt(false).unwrap();
        assert!(!rig.keyed);
        assert_eq!(
            *peer.lines.lock().unwrap(),
            ["T 0"],
            "{source}: no frequency byte reached the peer, and unkey still works"
        );
        // Positive local control: Remote cancellation must not gate local CAT.
        rig.set_freq(14_074_000).unwrap();
        assert_eq!(peer.lines.lock().unwrap().last().unwrap(), "F 14074000");
    }
}

#[test]
fn losing_authority_during_a_mode_reply_prevents_the_next_write_and_stays_unknown() {
    let authority = Arc::new(Revocation::default());
    let lost = authority.clone();
    let peer = Peer::new(move |line| {
        if line.starts_with("M ") {
            lost.revoke();
        }
        "RPRT 0\n".into()
    });
    let mut rig = Rig::rigctld(&peer.address);
    let (permission, completion) = permission(&authority, &Revocation::default());
    rig.remote_set_mode("CW", -1, &permission).unwrap();
    assert!(rig.remote_set_freq(7_030_000, &permission).is_err());
    assert_eq!(
        completion.outcome(),
        Outcome::Unknown {
            reason: Reason::HardwareUnconfirmed
        }
    );
    rig.ptt(false).unwrap();
    assert_eq!(*peer.lines.lock().unwrap(), ["M CW -1", "T 0"]);
}

#[test]
fn remote_cat_refuses_missing_hardware_and_mode_injection() {
    let peer = Peer::healthy();
    let mut rig = Rig::rigctld(&peer.address);
    let (permission, _) = permission(&Revocation::default(), &Revocation::default());
    for mode in ["", "CW\nT 1", "USB 0"] {
        assert_eq!(
            rig.remote_set_mode(mode, -1, &permission)
                .unwrap_err()
                .kind(),
            std::io::ErrorKind::InvalidInput
        );
    }
    let mut missing = Rig::with_control(None, PttMode::Vox);
    assert_eq!(
        missing
            .remote_set_freq(7_074_000, &permission)
            .unwrap_err()
            .kind(),
        std::io::ErrorKind::NotConnected
    );
    rig.ptt(false).unwrap();
    assert_eq!(*peer.lines.lock().unwrap(), ["T 0"]);
}

pub(crate) fn level_peer(
    level: tempo_app::engine::remote_radio::RadioLevel,
    initial: f32,
    intercept: impl Fn(&str, &mut RadioState, &Mutex<f32>) -> Option<String> + Send + 'static,
) -> Peer {
    let value = Mutex::new(initial);
    retuning_peer(14_074_000, "LSB", move |line, state| {
        if let Some(reply) = intercept(line, state, &value) {
            return Some(reply);
        }
        if line == format!("l {}", level.token()) {
            return Some(format!("{}\n", *value.lock().unwrap()));
        }
        if let Some(raw) = line.strip_prefix(&format!("L {} ", level.token())) {
            *value.lock().unwrap() = raw.parse().unwrap();
            return Some("RPRT 0\n".into());
        }
        None
    })
}

/// **THE PEER MUST NOT LOSE HALF A COMMAND.**
///
/// ⚠️ CI flake, diagnosed 2026-09-22, and it is a SECOND cause wearing the same reason as the
/// multi-line desync fixed in `rig.rs`. `BufReader::read_line` APPENDS what it has already
/// consumed from the socket before it returns a timeout, and the `String` it appended into was
/// created *inside* the read loop — so a command split across the peer's 20 ms read window had
/// its first half consumed and then dropped by the retry. The tail was then parsed as a whole
/// command, the peer answered `RPRT -1` to a fragment, and the client's read came back empty:
/// `Reason::ReadingUnavailable`, for whichever verb happened to be cut.
///
/// That is why the failing member MOVED between runs — `Level(Power)` on one, `Filter` on the
/// next — while the reason stayed the same, and why the identical SHA went green as a branch and
/// red on main. It is a harness fault that reads exactly like a product one.
#[test]
fn a_command_split_across_the_read_window_is_not_half_lost() {
    use std::io::Write;
    let peer = Peer::new(|line| match line {
        "f" => "14074000\n".to_string(),
        _ => "RPRT -1\n".to_string(),
    });
    let mut client = std::net::TcpStream::connect(&peer.address).expect("connect");
    client
        .set_read_timeout(Some(Duration::from_secs(5)))
        .unwrap();
    // Send `f\n` in two writes, with a gap LONGER than the peer's 20 ms read window, so the
    // first half is consumed by a `read_line` that then times out.
    client.write_all(b"f").unwrap();
    client.flush().unwrap();
    std::thread::sleep(Duration::from_millis(60));
    client.write_all(b"\n").unwrap();
    client.flush().unwrap();

    let mut reply = String::new();
    BufReader::new(client.try_clone().unwrap())
        .read_line(&mut reply)
        .expect("the peer answered");
    assert_eq!(
        reply, "14074000\n",
        "the peer must answer the whole command `f`, not a fragment of it"
    );
    assert_eq!(
        *peer.lines.lock().unwrap(),
        ["f"],
        "the peer must have SEEN `f`, not the tail left after a dropped half"
    );
}
