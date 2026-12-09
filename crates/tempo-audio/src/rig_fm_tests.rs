use super::*;
use crate::rig::remote::RepeaterConfig;

fn peer(
    mode: &str,
    intercept: impl Fn(&str, &mut RadioState) -> Option<String> + Send + 'static,
) -> Peer {
    let config = Mutex::new(("None".to_string(), 600_000i64, 0u32));
    retuning_peer(146_520_000, mode, move |line, state| {
        if let Some(reply) = intercept(line, state) {
            return Some(reply);
        }
        let mut c = config.lock().unwrap();
        match line {
            "r" => return Some(format!("{}\n", c.0)),
            "o" => return Some(format!("{}\n", c.1)),
            "c" => return Some(format!("{}\n", c.2)),
            _ => (),
        }
        if let Some(value) = line.strip_prefix("R ") {
            c.0 = value.into();
        } else if let Some(value) = line.strip_prefix("O ") {
            c.1 = value.parse().unwrap();
        } else if let Some(value) = line.strip_prefix("C ") {
            c.2 = value.parse().unwrap();
        } else {
            return None;
        }
        Some("RPRT 0\n".into())
    })
}
fn writes(peer: &Peer) -> Vec<String> {
    peer.lines
        .lock()
        .unwrap()
        .iter()
        .filter(|s| s.starts_with("R ") || s.starts_with("O ") || s.starts_with("C "))
        .cloned()
        .collect()
}
#[test]
fn remote_fm_exact_native_writes_read_back_shift_offset_and_tone_without_keying() {
    for mode in ["FM", "PKTFM"] {
        let peer = peer(mode, |_, _| None);
        let mut rig = Rig::rigctld(&peer.address);
        let (permission, receipt) = permission(&Revocation::default(), &Revocation::default());
        let target = RepeaterConfig::new("plus", 5_000_000, 88.56).unwrap();
        let position = Position::new(146_520_000, mode).unwrap();
        let read = rig
            .remote_fm_repeater(position.clone(), &target, &permission)
            .unwrap();
        assert_eq!(read.position(), &position);
        assert_eq!(read.repeater(), Some(&target));
        assert_eq!(writes(&peer), ["R +", "O 5000000", "C 886"]);
        assert!(matches!(receipt.outcome(), Outcome::Pending));
        assert!(!peer
            .lines
            .lock()
            .unwrap()
            .iter()
            .any(|s| s.starts_with("T ")));
        let before = writes(&peer).len();
        let read = rig
            .remote_fm_repeater(position, &target, &permission)
            .unwrap();
        assert_eq!(read.repeater(), Some(&target));
        assert_eq!(
            writes(&peer).len(),
            before,
            "matching hardware needs no rewrite"
        );
    }
}
#[test]
fn remote_fm_zero_offset_keeps_the_native_leave_offset_unchanged_behavior() {
    let peer = peer("FM", |_, _| None);
    let mut rig = Rig::rigctld(&peer.address);
    let (permission, _) = permission(&Revocation::default(), &Revocation::default());
    let target = RepeaterConfig::new("minus", 0, 100.0).unwrap();
    let read = rig
        .remote_fm_repeater(
            Position::new(146_520_000, "FM").unwrap(),
            &target,
            &permission,
        )
        .unwrap();
    let observed = read.repeater().unwrap();
    assert_eq!(observed.shift(), "minus");
    assert_eq!(observed.offset_hz(), 600_000);
    assert_eq!(observed.tone_hz(), 100.0);
    assert_eq!(writes(&peer), ["R -", "C 1000"]);
}
#[test]
fn remote_fm_missing_or_unconfirmed_state_never_claims_a_completed_configuration() {
    for failure in [
        "missing",
        "invalid shift",
        "negative offset",
        "error with value",
        "bad tone",
        "keyed",
        "split",
        "ack",
        "unconfirmed",
        "keyed after",
        "dial after",
    ] {
        let peer = peer("FM", move |line, state| match (failure, line) {
            ("missing", "o") => Some("RPRT -11\n".into()),
            ("invalid shift", "r") => Some("unknown\n".into()),
            ("negative offset", "o") => Some("-1\n".into()),
            ("error with value", "o") => Some("600000\nRPRT -1\n".into()),
            ("bad tone", "c") => Some("NaN\n".into()),
            ("keyed", "t") => Some("1\n".into()),
            ("split", "s") => Some("1\nVFOB\n".into()),
            ("ack", "R +") => Some("RPRT -1\n".into()),
            ("unconfirmed", "C 885") => Some("RPRT 0\n".into()),
            ("keyed after", "R +") => {
                state.keyed = true;
                None
            }
            ("dial after", "R +") => {
                state.dial += 100;
                None
            }
            _ => None,
        });
        let mut rig = Rig::rigctld(&peer.address);
        let (permission, receipt) = permission(&Revocation::default(), &Revocation::default());
        assert!(
            rig.remote_fm_repeater(
                Position::new(146_520_000, "FM").unwrap(),
                &RepeaterConfig::new("plus", 5_000_000, 88.5).unwrap(),
                &permission
            )
            .is_err(),
            "{failure}"
        );
        let attempted = ["ack", "unconfirmed", "keyed after", "dial after"].contains(&failure);
        assert_eq!(!writes(&peer).is_empty(), attempted, "{failure}");
        if attempted {
            assert!(
                matches!(receipt.outcome(), Outcome::Unknown { .. }),
                "{failure}"
            );
        } else {
            assert!(
                !matches!(receipt.outcome(), Outcome::Applied { .. }),
                "{failure}"
            );
        }
        assert!(writes(&peer).len() <= 3);
    }
}
#[test]
fn remote_fm_revocation_between_fields_stops_remaining_writes_and_allows_a_fresh_intent() {
    let authority = Arc::new(Revocation::default());
    let revoke = authority.clone();
    let peer = peer("FM", move |line, _| {
        if line == "R +" {
            revoke.revoke();
        }
        None
    });
    let mut rig = Rig::rigctld(&peer.address);
    let native = Revocation::default();
    let (old, receipt) = permission(&authority, &native);
    let position = Position::new(146_520_000, "FM").unwrap();
    let target = RepeaterConfig::new("plus", 5_000_000, 88.5).unwrap();
    assert!(rig
        .remote_fm_repeater(position.clone(), &target, &old)
        .is_err());
    assert_eq!(writes(&peer), ["R +"]);
    assert!(matches!(receipt.outcome(), Outcome::Unknown { .. }));
    let (fresh, _) = permission(&authority, &native);
    assert!(rig.remote_fm_repeater(position, &target, &fresh).is_ok());
    assert_eq!(writes(&peer), ["R +", "O 5000000", "C 885"]);
}
#[test]
fn remote_fm_uses_closed_finite_configuration_and_an_fm_position() {
    for shift in ["plus\nT 1", "", "UP"] {
        assert!(RepeaterConfig::new(shift, 600_000, 88.5).is_err());
    }
    for tone in [f32::NAN, f32::INFINITY, -1.0, f32::MAX] {
        assert!(RepeaterConfig::new("simplex", 600_000, tone).is_err());
    }
    assert!(RepeaterConfig::new("plus", -1, 0.0).is_err());
    let peer = peer("LSB", |_, _| None);
    let mut rig = Rig::rigctld(&peer.address);
    let (permission, _) = permission(&Revocation::default(), &Revocation::default());
    assert!(rig
        .remote_fm_repeater(
            Position::new(146_520_000, "LSB").unwrap(),
            &RepeaterConfig::new("simplex", 0, 0.0).unwrap(),
            &permission
        )
        .is_err());
    assert!(peer.lines.lock().unwrap().is_empty());
}

#[test]
fn remote_fm_checks_permission_at_the_first_socket_write() {
    let peer = peer("FM", |_, _| None);
    let authority = Arc::new(Revocation::default());
    let native = Revocation::default();
    let (old, receipt) = permission(&authority, &native);
    let revoke = authority.clone();
    let mut rig = Rig::rigctld(&peer.address);
    rig.before_remote_write = Some(Box::new(move || revoke.revoke()));
    let position = Position::new(146_520_000, "FM").unwrap();
    let target = RepeaterConfig::new("plus", 5_000_000, 88.5).unwrap();
    assert!(rig
        .remote_fm_repeater(position.clone(), &target, &old)
        .is_err());
    assert!(writes(&peer).is_empty());
    assert!(!matches!(receipt.outcome(), Outcome::Applied { .. }));
    let (fresh, _) = permission(&authority, &native);
    assert!(rig.remote_fm_repeater(position, &target, &fresh).is_ok());
    assert_eq!(writes(&peer), ["R +", "O 5000000", "C 885"]);
}

/// An FTX-1 behind the bundled Hamlib 4.7.1 (#642): the 2 m and 70 cm offset menus count 50 kHz
/// steps, and Hamlib's `O` / `o` divide and multiply by 10 000 (2 m) or 100 000 (70 cm) instead.
/// `menu` is the menu's raw count, so `o` reports what 4.7.1 would and `O` writes what it would.
fn ftx1_peer(dial: u64, menu: u32, takes_writes: bool) -> (Peer, Arc<Mutex<u32>>) {
    let menu = Arc::new(Mutex::new(menu));
    let shared = menu.clone();
    let (item, hamlib_unit) = if dial < 200_000_000 {
        ("EX010318", 10_000)
    } else {
        ("EX010319", 100_000)
    };
    let tone = Mutex::new(0u32);
    let shift = Mutex::new("None".to_string());
    let peer = retuning_peer(dial, "FM", move |line, _| {
        let mut m = shared.lock().unwrap();
        Some(match line {
            "r" => format!("{}\n", shift.lock().unwrap()),
            "c" => format!("{}\n", tone.lock().unwrap()),
            "o" => format!("{}\n", *m as i64 * hamlib_unit),
            _ if line == format!("w {item};") => format!("{item}{:04};\n", *m),
            _ if line.starts_with("W ") => {
                let raw = line.strip_prefix("W ")?.strip_suffix("; 0")?;
                let value = raw.strip_prefix(item)?.parse().ok()?;
                if takes_writes {
                    *m = value;
                }
                "\n".into()
            }
            _ if line.starts_with("O ") => {
                *m = (line[2..].parse::<i64>().ok()? / hamlib_unit) as u32;
                "RPRT 0\n".into()
            }
            _ if line.starts_with("R ") => {
                *shift.lock().unwrap() = line[2..].into();
                "RPRT 0\n".into()
            }
            _ if line.starts_with("C ") => {
                *tone.lock().unwrap() = line[2..].parse().ok()?;
                "RPRT 0\n".into()
            }
            _ => return None,
        })
    });
    (peer, menu)
}
fn offset_writes(peer: &Peer) -> Vec<String> {
    peer.lines
        .lock()
        .unwrap()
        .iter()
        .filter(|s| s.starts_with("O ") || s.starts_with("W "))
        .cloned()
        .collect()
}

/// #642 — a Remote repeater push on an FTX-1 on 2 m or 70 cm writes the radio's own offset menu in
/// its 50 kHz steps, exactly as the desktop does, and confirms it by reading that menu back. It
/// never sends `O`, which 4.7.1 turns into five times (2 m) or half (70 cm) the offset.
#[test]
fn remote_fm_on_an_ftx1_writes_the_2m_and_70cm_offset_menu_in_50khz_steps() {
    for (dial, offset, write, menu_after, reads) in [
        (146_520_000, 600_000, "W EX0103180012; 0", 12, 600_000),
        (442_000_000, 5_000_000, "W EX0103190100; 0", 100, 5_000_000),
        // Off the grid: the nearest step, and the read-back is that step.
        (146_520_000, 625_000, "W EX0103180013; 0", 13, 650_000),
    ] {
        let (peer, menu) = ftx1_peer(dial, 0, true);
        let mut rig = Rig::rigctld(&peer.address);
        rig.set_hamlib_model(1051);
        let (perm, _) = permission(&Revocation::default(), &Revocation::default());
        let position = Position::new(dial, "FM").unwrap();
        let read = rig
            .remote_fm_repeater(
                position.clone(),
                &RepeaterConfig::new("minus", offset, 0.0).unwrap(),
                &perm,
            )
            .unwrap_or_else(|e| panic!("{dial} Hz, {offset} Hz: {e:?}"));
        assert_eq!(offset_writes(&peer), [write], "{dial} Hz, {offset} Hz");
        assert_eq!(*menu.lock().unwrap(), menu_after, "{dial} Hz, {offset} Hz");
        assert_eq!(read.repeater().unwrap().offset_hz(), reads);
        // The read-back matches, so a second push writes nothing.
        let (perm, _) = permission(&Revocation::default(), &Revocation::default());
        rig.remote_fm_repeater(
            position,
            &RepeaterConfig::new("minus", offset, 0.0).unwrap(),
            &perm,
        )
        .unwrap();
        assert_eq!(offset_writes(&peer), [write], "{dial} Hz: no rewrite");
    }
}

/// #642 — the offset the desktop already set right (menu 12 = 600 kHz) is read as 600 kHz and left
/// alone. Reading it through 4.7.1's `o` saw 120 kHz, rewrote `O 600000` (3 MHz) and then
/// confirmed that, so the desktop never put it right again.
#[test]
fn remote_fm_on_an_ftx1_leaves_a_correct_offset_menu_alone() {
    let (peer, menu) = ftx1_peer(146_520_000, 12, true);
    let mut rig = Rig::rigctld(&peer.address);
    rig.set_hamlib_model(1051);
    let (perm, _) = permission(&Revocation::default(), &Revocation::default());
    let read = rig
        .remote_fm_repeater(
            Position::new(146_520_000, "FM").unwrap(),
            &RepeaterConfig::new("minus", 600_000, 0.0).unwrap(),
            &perm,
        )
        .unwrap();
    assert_eq!(read.repeater().unwrap().offset_hz(), 600_000);
    assert!(offset_writes(&peer).is_empty());
    assert_eq!(*menu.lock().unwrap(), 12);
}

/// An offset the menu cannot hold (past 2000 steps) is refused before anything is written, and a
/// menu that does not take the value is never reported confirmed.
#[test]
fn remote_fm_on_an_ftx1_never_confirms_an_offset_the_menu_did_not_take() {
    let (peer, _) = ftx1_peer(442_000_000, 0, true);
    let mut rig = Rig::rigctld(&peer.address);
    rig.set_hamlib_model(1051);
    let (perm, receipt) = permission(&Revocation::default(), &Revocation::default());
    assert!(matches!(
        rig.remote_fm_repeater(
            Position::new(442_000_000, "FM").unwrap(),
            &RepeaterConfig::new("plus", 100_025_000, 0.0).unwrap(),
            &perm,
        ),
        Err(Reason::InvalidAction)
    ));
    assert!(peer
        .lines
        .lock()
        .unwrap()
        .iter()
        .all(|s| !s.starts_with("W ") && !s.starts_with("O ") && !s.starts_with("R ")));
    assert!(!matches!(receipt.outcome(), Outcome::Applied { .. }));

    // The radio answers the write but keeps its old value: unconfirmed, never applied.
    let (peer, menu) = ftx1_peer(146_520_000, 0, false);
    let mut rig = Rig::rigctld(&peer.address);
    rig.set_hamlib_model(1051);
    let (perm, receipt) = permission(&Revocation::default(), &Revocation::default());
    assert!(matches!(
        rig.remote_fm_repeater(
            Position::new(146_520_000, "FM").unwrap(),
            &RepeaterConfig::new("minus", 600_000, 0.0).unwrap(),
            &perm,
        ),
        Err(Reason::HardwareUnconfirmed)
    ));
    assert_eq!(offset_writes(&peer), ["W EX0103180012; 0"]);
    assert_eq!(*menu.lock().unwrap(), 0);
    assert!(!matches!(receipt.outcome(), Outcome::Applied { .. }));
}

/// Everything else keeps `O` / `o`: the FTX-1 on 10 m and 6 m, and every other model on 2 m.
#[test]
fn remote_fm_keeps_o_on_every_other_rig_and_ftx1_band() {
    for (model, dial) in [
        (1051, 29_620_000),
        (1051, 52_525_000),
        (1035, 146_520_000),
        (0, 442_000_000),
    ] {
        let peer = retuning_peer(dial, "FM", {
            let c = Mutex::new(0i64);
            move |line, _| match line {
                "r" => Some("-\n".into()),
                "c" => Some("0\n".into()),
                "o" => Some(format!("{}\n", c.lock().unwrap())),
                _ if line.starts_with("O ") => {
                    *c.lock().unwrap() = line[2..].parse().ok()?;
                    Some("RPRT 0\n".into())
                }
                _ => None,
            }
        });
        let mut rig = Rig::rigctld(&peer.address);
        rig.set_hamlib_model(model);
        let (perm, _) = permission(&Revocation::default(), &Revocation::default());
        rig.remote_fm_repeater(
            Position::new(dial, "FM").unwrap(),
            &RepeaterConfig::new("minus", 500_000, 0.0).unwrap(),
            &perm,
        )
        .unwrap_or_else(|e| panic!("model {model} on {dial}: {e:?}"));
        assert_eq!(
            offset_writes(&peer),
            ["O 500000"],
            "model {model} on {dial}"
        );
        assert!(
            !peer
                .lines
                .lock()
                .unwrap()
                .iter()
                .any(|s| s.starts_with("w ")),
            "model {model} on {dial}"
        );
    }
}
