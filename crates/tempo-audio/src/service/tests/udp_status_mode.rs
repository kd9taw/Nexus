//! What the WSJT-X UDP Status says of the mode on each operating screen (#702).
//!
//! The mode used to be the FT screen's whatever screen was in use, so GridTracker showed FT8 while
//! the operator talked on Phone. WSJT-X has no Phone, CW, RTTY or PSK, so there is no word of its
//! own to match: the words here are the ones the contact would be logged under. Everything is read
//! off the encoded datagram, field by field, so no test here opens a socket.

use super::*;

/// The Status datagram a boundary would send for `e` as it stands.
fn datagram(e: &Engine) -> Vec<u8> {
    let status = wsjtx_status(e, e.settings().dial_hz(), "W9XYZ", "EN37", 0, false);
    tempo_net::wsjtx::encode_status("Nexus", &status.as_status())
}

/// Places in [`wsjtx_status_fields`]'s list.
const MODE: usize = 2;
const DX_CALL: usize = 3;
const REPORT: usize = 4;
const TX_MODE: usize = 5;
const DX_GRID: usize = 13;
const SUB_MODE: usize = 15;
const F_TOL: usize = 18;
const T_R: usize = 19;
const TX_MESSAGE: usize = 21;

/// The mode the Status names, held to be its TX mode too (WSJT-X sends `m_mode` for both).
fn mode_of(e: &Engine) -> String {
    let f = wsjtx_status_fields(&datagram(e));
    assert_eq!(f[MODE], f[TX_MODE], "one mode, both fields");
    f[MODE].clone()
}

fn engine_on(tier: Tier) -> Engine {
    let mut e = Engine::new("W9XYZ", "EN37", 0);
    e.set_tier(tier);
    e
}

/// ⭐ #702: every operating section names its own mode, after FT8 was the last FT mode used.
#[test]
fn the_status_names_the_mode_of_the_section_in_use() {
    let mut e = engine_on(Tier::Ft8);
    assert_eq!(mode_of(&e), "FT8", "control: the FT screen");
    for (section, mode) in [
        ("phone", "SSB"),
        ("cw", "CW"),
        ("rtty", "RTTY"),
        ("keyboard", "PSK31"),
        ("jtty", "JTTY"),
        ("digital", "FT8"),
    ] {
        e.set_operating_mode(section, false);
        assert_eq!(mode_of(&e), mode, "{section}");
    }
}

/// Phone says FM or AM when that is the voice mode, and PSK the sub-mode its contacts log under.
#[test]
fn the_status_names_the_voice_mode_and_the_psk_mode_picked() {
    let mut e = engine_on(Tier::Ft8);
    e.set_operating_mode("phone", false);
    for (pick, mode) in [("USB", "SSB"), ("LSB", "SSB"), ("FM", "FM"), ("AM", "AM")] {
        e.request_sideband_override(Some(pick));
        assert_eq!(mode_of(&e), mode, "{pick}");
    }
    e.set_operating_mode("keyboard", false);
    e.set_psk_mode(tempo_core::psk::PskModeKind::Qpsk31, false)
        .unwrap();
    assert_eq!(mode_of(&e), "QPSK31");
}

/// SSTV rides the Phone section and APRS rides whichever section it was opened from, so neither is
/// a section of its own: the SSTV screen and the APRS channel are what name them.
#[test]
fn the_status_names_sstv_and_aprs_while_they_are_in_use() {
    use tempo_app::engine::decoder_screens::DecoderScreen;
    let mut e = engine_on(Tier::Ft8);
    e.sstv_auto_arm();
    assert_eq!(
        mode_of(&e),
        "FT8",
        "the SSTV screen opened over FT8 claims nothing until it tunes: FT8 is still running"
    );
    e.sstv_tune(14.230, "20m", "USB");
    assert_eq!(mode_of(&e), "SSTV");
    e.set_sstv_armed(false);
    assert_eq!(
        mode_of(&e),
        "SSTV",
        "its receiver stopped, still its screen"
    );
    e.set_operating_mode("phone", false);
    e.leave_decoder_screen(DecoderScreen::Sstv);
    assert_eq!(mode_of(&e), "SSB", "back on Phone");

    e.set_operating_mode("digital", false);
    e.aprs_tune(144.390).unwrap();
    assert_eq!(mode_of(&e), "PKT", "APRS, opened from the FT screen");
    e.set_operating_mode("digital", false);
    assert_eq!(mode_of(&e), "FT8", "and FT8 again on the way back");
}

/// The FT and Tempo screens keep naming the mode picked there.
#[test]
fn the_digital_screens_name_the_mode_picked_there() {
    for (tier, mode) in [
        (Tier::Ft4, "FT4"),
        (Tier::Js8, "JS8"),
        (Tier::Msk144, "MSK144"),
        (Tier::Q65, "Q65"),
        (Tier::TempoFast, "TempoFast"),
    ] {
        assert_eq!(mode_of(&engine_on(tier)), mode);
    }
}

/// ⭐ MSK144 has an F Tol, so the Status carries it, as WSJT-X's does (`sbFtol`,
/// `widgets/mainwindow.cpp:13959-13968`), and a change of it is a Status of its own.
#[test]
fn the_status_carries_msk144s_f_tol() {
    let mut e = engine_on(Tier::Msk144);
    assert_eq!(wsjtx_status_fields(&datagram(&e))[F_TOL], "50", "default");
    let sent = wsjtx_status(&e, e.settings().dial_hz(), "W9XYZ", "EN37", 0, false);
    e.set_msk144_ftol(200);
    let changed = wsjtx_status_change(&sent, &e).expect("a change of F Tol is sent");
    assert_eq!(changed.freq_tol, 200);
    assert_eq!(wsjtx_status_fields(&datagram(&e))[F_TOL], "200");
}

/// ⭐ Nothing of the FT screen rides beside another screen's mode: its sub-mode, F Tol and T/R
/// period, and the station, report and message of its contact. "K1ABC" beside "SSB" would tell a
/// logger that K1ABC is being worked on Phone. All of it is back with the FT screen.
#[test]
fn nothing_of_the_ft_contact_rides_beside_another_screens_mode() {
    let max = u32::MAX.to_string();
    let mut e = wsjtx_status_engine();
    let f = wsjtx_status_fields(&datagram(&e));
    assert_eq!(
        (f[DX_CALL].as_str(), f[DX_GRID].as_str()),
        ("K1ABC", "FN42")
    );
    for section in ["phone", "cw", "rtty", "keyboard"] {
        e.set_operating_mode(section, false);
        let f = wsjtx_status_fields(&datagram(&e));
        for (field, name) in [
            (DX_CALL, "DX call"),
            (REPORT, "report"),
            (DX_GRID, "DX grid"),
            (TX_MESSAGE, "TX message"),
        ] {
            assert_eq!(f[field], "", "{section}: {name}");
        }
    }
    for tier in [Tier::Msk144, Tier::Q65] {
        let mut e = engine_on(tier);
        for section in ["phone", "cw", "rtty", "keyboard", "jtty"] {
            e.set_operating_mode(section, false);
            let f = wsjtx_status_fields(&datagram(&e));
            assert_eq!(f[SUB_MODE], "", "{tier:?} under {section}");
            assert_eq!(f[F_TOL], max, "{tier:?} under {section}");
            assert_eq!(f[T_R], max, "{tier:?} under {section}");
        }
    }
}

/// The change of screen is told at once, not at the next period.
#[test]
fn a_change_of_screen_is_a_status_of_its_own() {
    let mut e = engine_on(Tier::Ft8);
    let ft8 = wsjtx_status(&e, e.settings().dial_hz(), "W9XYZ", "EN37", 0, false);
    e.set_operating_mode("phone", false);
    let phone = wsjtx_status_change(&ft8, &e).expect("sent on the change");
    assert_eq!(phone.mode, "SSB");
    assert_eq!(wsjtx_status_change(&phone, &e), None, "and only once");
}

/// ⛔ The FT8 and FT4 Status, byte for byte as it went out before the mode followed the screen.
#[test]
fn the_ft8_and_ft4_status_datagrams_are_unchanged_to_the_byte() {
    for (tier, golden) in [(Tier::Ft8, FT8_STATUS), (Tier::Ft4, FT4_STATUS)] {
        let mut e = wsjtx_status_engine();
        if tier != Tier::Ft8 {
            e.set_tier(tier);
            e.override_next_tx("K1ABC", Some("FN42"), "K1ABC W9XYZ -12");
        }
        let hex: String = datagram(&e).iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(hex, golden, "{tier:?}");
    }
}

const FT8_STATUS: &str =
    "adbccbda0000000300000001000000054e657875730000000000d6c0900000000346543800000005\
    4b31414243000000032d313200000003465438010100000005dc000005dc00000005573958595a00\
    000004454e333700000004464e343200000000000000ffffffffffffffff0000000744656661756c\
    74000000254b3141424320573958595a202d31322020202020202020202020202020202020202020\
    2020";
const FT4_STATUS: &str =
    "adbccbda0000000300000001000000054e657875730000000000d6d8000000000346543400000005\
    4b31414243000000032d313200000003465434010000000005dc000005dc00000005573958595a00\
    000004454e333700000004464e343200000000000000ffffffffffffffff0000000744656661756c\
    74000000254b3141424320573958595a202d31322020202020202020202020202020202020202020\
    2020";
