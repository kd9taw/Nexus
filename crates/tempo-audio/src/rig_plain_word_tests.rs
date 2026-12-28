//! Remote on a radio whose DATA flag Nexus sends itself (the IC-746PRO, [`Rig::set_civ_data_flag`]):
//! Hamlib reads its `PKTUSB` back as `USB`, and Remote takes that for the DATA mode it asked for, at
//! every read of a transaction. Any other word, and every other radio, is compared as read.
use super::*;
use crate::rig::remote::{Handoff, RepeaterConfig};
use tempo_app::engine::remote_radio::{AgcSpeed, RadioLevel};

/// `peer`'s radio with its DATA flag sent by Nexus, as `probe_cat` opens an IC-746PRO.
fn flagged(peer: &Peer) -> Rig {
    let mut rig = Rig::rigctld(&peer.address);
    rig.set_civ_data_flag(Some(0x66));
    rig
}

/// That radio with a power level, an AGC speed and an FM repeater setting, all of them taken.
/// `after` runs behind every line it answered.
fn station_peer(
    dial: u64,
    mode: &str,
    after: impl Fn(&str, &mut RadioState) + Send + 'static,
) -> Peer {
    let set = Mutex::new(std::collections::HashMap::from([
        ("RFPOWER".to_string(), "0.8".to_string()),
        ("AGC".into(), "3".into()),
        ("R".into(), "None".into()),
        ("O".into(), "600000".into()),
        ("C".into(), "0".into()),
    ]));
    retuning_peer(dial, mode, move |line, state| {
        let mut set = set.lock().unwrap();
        let reply = if let Some(token) = line.strip_prefix("l ") {
            set.get(token).map(|v| format!("{v}\n"))
        } else if let "r" | "o" | "c" = line {
            set.get(&line.to_uppercase()).map(|v| format!("{v}\n"))
        } else if let ["L", token, value] | [token @ ("R" | "O" | "C"), value] =
            line.split(' ').collect::<Vec<_>>()[..]
        {
            set.insert(token.into(), value.into());
            Some("RPRT 0\n".into())
        } else {
            plain_reading(line, state)
        };
        after(line, state);
        reply
    })
}

fn handoff(from: (u64, &str), to: (u64, &str)) -> Handoff {
    Handoff::new(
        retune(from, to),
        vec![(RadioLevel::Power, 0.35)],
        Some(AgcSpeed::Fast),
        to.1.ends_with("FM")
            .then(|| RepeaterConfig::new("plus", 0, 88.56).unwrap()),
    )
    .unwrap()
}

/// From FT8 to FT8 on another band, to a dial beside it, to Phone, to CW, and back to FT8: each is
/// confirmed as the mode asked for, with the lines any other radio gets and the flag behind them.
#[test]
fn remote_leaves_ft8_changes_its_band_and_comes_back() {
    let flag = |on: u8| format!("+\\send_raw 14 xfe:xfe:x66:xe0:x1a:x06:x0{on}:xfd");
    for (from, to, flags) in [
        ((14_074_000, "PKTUSB"), (7_074_000, "PKTUSB"), vec![flag(1)]),
        (
            (14_074_000, "PKTUSB"),
            (14_080_000, "PKTUSB"),
            vec![flag(1)],
        ),
        ((14_074_000, "PKTUSB"), (14_250_000, "USB"), vec![flag(0)]),
        ((14_074_000, "PKTUSB"), (7_200_000, "LSB"), vec![flag(0)]),
        ((14_074_000, "PKTUSB"), (14_030_000, "CW"), vec![]),
        ((14_030_000, "CW"), (14_074_000, "PKTUSB"), vec![flag(1)]),
        ((14_250_000, "USB"), (14_074_000, "PKTUSB"), vec![flag(1)]),
    ] {
        let case = format!("{from:?} to {to:?}");
        let peer = retuning_peer(from.0, from.1.trim_start_matches("PKT"), plain_reading);
        let (permission, _) = permission(&Revocation::default(), &Revocation::default());
        let read = flagged(&peer).remote_retune(retune(from, to), &permission);
        let at = Position::new(to.0, to.1).unwrap();
        assert_eq!(read.expect(&case).position(), &at, "{case}");
        let set = [format!("M {} -1", to.1), format!("F {}", to.0)];
        assert_eq!(writes(&peer), set, "{case}");
        let lines = peer.lines.lock().unwrap();
        let sent: Vec<_> = lines.iter().filter(|l| l.contains("send_raw")).collect();
        assert_eq!(sent, flags.iter().collect::<Vec<_>>(), "{case}");
    }
}

/// A band that brings its own mode back is set right once more, and confirmed.
#[test]
fn remote_sets_ft8_right_on_a_band_that_recalls_another_mode() {
    let peer = retuning_peer(14_074_000, "USB", |line, state| {
        state.band_stack = true;
        plain_reading(line, state)
    });
    let (permission, _) = permission(&Revocation::default(), &Revocation::default());
    let read = flagged(&peer).remote_retune(
        retune((14_074_000, "PKTUSB"), (21_074_000, "PKTUSB")),
        &permission,
    );
    assert_eq!(read.unwrap().position().mode(), "PKTUSB");
    let once = ["M PKTUSB -1", "F 21074000"];
    assert_eq!(writes(&peer), [once, once].concat());
}

/// The radio being left on FT8 is unkeyed, and the one arriving in a DATA mode is configured whole:
/// levels, AGC and an FM repeater, each of which looks at the mode before and after it.
#[test]
fn remote_changes_to_and_from_a_radio_on_ft8() {
    let ft8 = Position::new(14_074_000, "PKTUSB").unwrap();
    let peer = station_peer(14_074_000, "USB", |_, _| ());
    let (permit, _) = permission(&Revocation::default(), &Revocation::default());
    let left = flagged(&peer).remote_unkey_idle(ft8.clone(), &permit);
    assert_eq!(left.unwrap().position(), &ft8);
    assert_eq!(writes(&peer), ["T 0"]);

    for (from, to) in [
        ((14_250_000, "USB"), (14_074_000, "PKTUSB")),
        ((14_074_000, "PKTUSB"), (144_390_000, "PKTFM")),
    ] {
        let peer = station_peer(from.0, "USB", |_, _| ());
        let (permit, _) = permission(&Revocation::default(), &Revocation::default());
        let read = flagged(&peer).remote_handoff(handoff(from, to), &permit);
        let at = Position::new(to.0, to.1).unwrap();
        assert_eq!(read.expect(to.1).radio().position(), &at);
    }
}

/// THE RULE GIVES NOTHING ELSE AWAY. A radio really in another mode is refused where the
/// transaction starts and where it ends, one that reads DATA where voice was asked for as well,
/// and a radio whose flag Nexus does not send is still refused for `USB` in place of `PKTUSB`.
#[test]
fn remote_still_refuses_a_radio_in_the_wrong_mode() {
    let ft8 = (14_074_000, "PKTUSB");
    // At the start: nothing is written.
    for (reads, wants, data_flag) in [
        ("LSB", "PKTUSB", true),
        ("CW", "PKTUSB", true),
        ("FM", "PKTUSB", true),
        ("USB", "PKTLSB", true),
        ("PKTUSB", "USB", true),
        ("USB", "PKTUSB", false),
    ] {
        for road in ["retune", "handoff", "release"] {
            let case = format!("{road}: reads {reads}, wants {wants}, flag {data_flag}");
            let peer = station_peer(ft8.0, reads, |_, _| ());
            let mut rig = flagged(&peer);
            if !data_flag {
                rig.set_civ_data_flag(None);
            }
            let (permit, _) = permission(&Revocation::default(), &Revocation::default());
            let from = (ft8.0, wants);
            let refused = match road {
                "retune" => rig.remote_retune(retune(from, (7_074_000, "PKTUSB")), &permit),
                "handoff" => rig
                    .remote_handoff(handoff(from, (7_074_000, "PKTUSB")), &permit)
                    .map(|read| read.into_radio()),
                _ => rig.remote_unkey_idle(Position::new(from.0, wants).unwrap(), &permit),
            };
            assert_eq!(refused.unwrap_err(), Reason::ContextChanged, "{case}");
            assert!(writes(&peer).is_empty(), "{case}: {:?}", writes(&peer));
        }
    }
    // Behind a write: the mode turned at the radio right after `line`.
    for line in ["M PKTUSB -1", "F 14074000", "L RFPOWER 0.350", "L AGC 2"] {
        let peer = station_peer(14_250_000, "USB", move |sent, state| {
            if sent == line {
                state.mode = "LSB".into();
            }
        });
        let (permit, _) = permission(&Revocation::default(), &Revocation::default());
        let refused = flagged(&peer).remote_handoff(handoff((14_250_000, "USB"), ft8), &permit);
        assert!(refused.is_err(), "LSB behind {line}");
    }
    let peer = station_peer(ft8.0, "USB", |sent, state| {
        if sent == "T 0" {
            state.mode = "LSB".into();
        }
    });
    let (permit, _) = permission(&Revocation::default(), &Revocation::default());
    let expected = Position::new(ft8.0, ft8.1).unwrap();
    let refused = flagged(&peer).remote_unkey_idle(expected, &permit);
    assert_eq!(refused.unwrap_err(), Reason::HardwareUnconfirmed);
}
