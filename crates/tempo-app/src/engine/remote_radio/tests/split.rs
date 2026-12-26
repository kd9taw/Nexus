//! Remote split, RIT, XIT and VFO: the station rules beneath the browser grammar.
use super::*;
use crate::settings::{LicenseClass, RouteMode};

fn link(s: &Station) -> u64 {
    s.engine
        .remote_monitor_observation()
        .radio
        .readings
        .cat
        .unwrap()
        .connection_generation
}

type Attempt = fn(&mut Engine, u64, &Permit) -> Result<(), Reason>;

fn split(e: &mut Engine, c: u64, p: &Permit) -> Result<(), Reason> {
    e.queue_remote_split(None, Some(14.076), c, p)
}
fn rit(e: &mut Engine, c: u64, p: &Permit) -> Result<(), Reason> {
    e.queue_remote_rit(0, 20, c, p)
}
fn xit(e: &mut Engine, c: u64, p: &Permit) -> Result<(), Reason> {
    e.queue_remote_xit(0, 20, c, p)
}
fn vfo(e: &mut Engine, c: u64, p: &Permit) -> Result<(), Reason> {
    e.queue_remote_vfo(false, true, c, p)
}
const ALL: [(&str, Attempt); 4] = [("split", split), ("rit", rit), ("xit", xit), ("vfo", vfo)];

fn attempt(s: &mut Station, run: Attempt) -> Result<(), Reason> {
    let connection = link(s);
    let permit = s.authority.permit(unexpired_deadline()).unwrap();
    run(&mut s.engine, connection, &permit)
}

#[test]
fn an_idle_station_accepts_each_request_without_arming_or_retuning() {
    for (name, run) in ALL {
        let mut s = Station::new(OperatingMode::Digital);
        let generation = s.engine.tx_gate_gen;
        let dial = s.engine.settings.dial_hz();
        attempt(&mut s, run).unwrap_or_else(|r| panic!("{name}: {r:?}"));
        assert!(!s.engine.tx_enabled(), "{name}");
        assert!(s.engine.tx_owner().is_none(), "{name}");
        assert_eq!(
            s.engine.tx_gate_gen, generation,
            "{name} leaves the TX gate alone"
        );
        assert_eq!(s.engine.settings.dial_hz(), dial, "{name}");
        assert!(s.engine.take_remote_radio().is_none(), "{name}");
        assert!(!s.path.exists(), "{name} saves nothing");
    }
}

#[test]
fn held_contexts_and_lapsed_authority_are_refused_before_any_request() {
    for context in 0..8 {
        for (name, run) in ALL {
            let mut s = Station::new(OperatingMode::Digital);
            let connection = link(&s);
            let permit = s.authority.permit(unexpired_deadline()).unwrap();
            match context {
                0 => s.engine.aprs_fm = true,
                1 => s.engine.fm_channel = true,
                2 => s.engine.sat_dial_owner = Some(("test pass".into(), 0)),
                3 => s.engine.machinery_park = Some("parked".into()),
                4 => s.engine.route_intent = Some(RouteMode::Fm),
                5 => s.engine.immediate_retune = true,
                // The browser's authority lapses after the permit was issued.
                6 => s.authority.revoke(),
                _ => s.engine.remote_settings_path = None,
            }
            let expected = match context {
                6 => Reason::AuthorityExpired,
                7 => Reason::UnsupportedAction,
                _ => Reason::StationBusy,
            };
            assert_eq!(
                run(&mut s.engine, connection, &permit),
                Err(expected),
                "{name} in context {context}"
            );
            assert_eq!(s.engine.take_split_request(), None);
            assert_eq!(s.engine.take_rit_apply(), None);
            assert_eq!(s.engine.take_xit_apply(), None);
            assert_eq!(s.engine.take_vfo_apply(), None);
        }
    }
}

#[test]
fn transmit_frequency_requests_wait_for_an_idle_transmitter_and_rit_does_not() {
    for (name, run) in ALL {
        let mut s = Station::new(OperatingMode::Digital);
        s.engine.set_tx_enabled(true);
        // Arming TX queues a retune one-shot the radio loop consumes on its next pass.
        s.engine.take_immediate_retune();
        let generation = s.engine.tx_gate_gen;
        let result = attempt(&mut s, run);
        if name == "rit" {
            assert_eq!(result, Ok(()));
        } else {
            assert_eq!(result, Err(Reason::StationBusy), "{name}");
        }
        assert!(s.engine.tx_enabled(), "{name} leaves the latch as it was");
        assert_eq!(s.engine.tx_gate_gen, generation, "{name}");
    }
}

#[test]
fn the_licence_judges_the_requested_transmit_frequency() {
    // A Technician may not transmit FT8 on 20 m at all: the split is refused before the verb.
    let mut s = Station::new(OperatingMode::Digital);
    s.engine.settings.license_class = LicenseClass::Technician;
    assert_eq!(attempt(&mut s, split), Err(Reason::OutsidePrivileges));
    assert_eq!(attempt(&mut s, xit), Err(Reason::OutsidePrivileges));
    assert_eq!(s.engine.split_tx_mhz(), None);
    assert_eq!(s.engine.take_xit_apply(), None);
    // Clearing a split never needs a privilege check.
    s.engine.split_tx_mhz = Some(14.076);
    let connection = link(&s);
    let permit = s.authority.permit(unexpired_deadline()).unwrap();
    assert_eq!(
        s.engine
            .queue_remote_split(Some(14.076), None, connection, &permit),
        Ok(())
    );
    assert_eq!(s.engine.split_tx_mhz(), None);
    // Positive control: a General on the same dial is allowed.
    let mut g = Station::new(OperatingMode::Digital);
    g.engine.settings.license_class = LicenseClass::General;
    assert_eq!(attempt(&mut g, split), Ok(()));
}

/// ⛔ A Remote split proposed while the split is REVERSED (VFO B selected on an Icom behind Hamlib,
/// which then transmits on VFO A) is judged at the proposal. 14.200 is Extra-only phone; VFO A,
/// 14.250, is inside General phone, and judged there the proposal was admitted.
#[test]
fn a_remote_split_while_reversed_is_judged_at_the_proposal() {
    let mut s = Station::new(OperatingMode::Phone);
    s.engine.settings.license_class = LicenseClass::General;
    s.engine.set_frequency(14.250, "20m", "USB");
    s.engine.take_immediate_retune();
    s.sample(14_250_000, "USB");
    s.engine.split_tx_mhz = Some(14.300);
    s.engine.tx_split_confirmed_hz = Some(14_300_000);
    s.engine.split_tx_on_vfo_a_hz = Some(14_250_000);
    let connection = link(&s);
    let permit = s.authority.permit(unexpired_deadline()).unwrap();
    assert_eq!(
        s.engine
            .queue_remote_split(Some(14.300), Some(14.200), connection, &permit),
        Err(Reason::OutsidePrivileges)
    );
    assert_eq!(
        s.engine.split_tx_mhz(),
        Some(14.300),
        "nothing was requested"
    );
    // Control: a proposal inside General phone is admitted.
    assert_eq!(
        s.engine
            .queue_remote_split(Some(14.300), Some(14.310), connection, &permit),
        Ok(())
    );
}

/// A General in Phone on 40 m at 7.290 with the cockpit's mode pick `pick` (`None` = AUTO), idle
/// and freshly read, so the only thing a split or XIT request can be refused on is the licence.
fn general_phone_on_40m(pick: Option<&str>) -> Station {
    let mut s = Station::new(OperatingMode::Phone);
    s.engine.settings.license_class = LicenseClass::General;
    s.engine.set_frequency(7.290, "40m", "LSB");
    s.engine.request_sideband_override(pick);
    s.engine.take_immediate_retune();
    s.sample(7_290_000, pick.unwrap_or("LSB"));
    assert_eq!(
        s.engine.sideband_override().as_deref(),
        pick,
        "precondition"
    );
    s
}

fn split_to_7299(e: &mut Engine, c: u64, p: &Permit) -> Result<(), Reason> {
    e.queue_remote_split(None, Some(7.299), c, p)
}
fn xit_to_7299(e: &mut Engine, c: u64, p: &Permit) -> Result<(), Reason> {
    e.queue_remote_xit(0, 9_000, c, p)
}

/// A Remote split must be judged in the Phone mode the rig is actually in, exactly as the
/// station's key-time gate judges it — or the browser is handed a transmit frequency the
/// station then refuses to key. 7.299 is inside the band on LSB (AUTO below 10 MHz) and across
/// the 7.300 band edge on USB.
#[test]
fn a_remote_split_is_judged_in_the_picked_phone_mode() {
    let mut auto = general_phone_on_40m(None);
    assert_eq!(
        attempt(&mut auto, split_to_7299),
        Ok(()),
        "control: 7.299 LSB is inside a General's 40 m phone segment"
    );
    let mut usb = general_phone_on_40m(Some("USB"));
    assert_eq!(
        attempt(&mut usb, split_to_7299),
        Err(Reason::OutsidePrivileges),
        "7.299 USB transmits across the 7.300 band edge"
    );
    assert_eq!(
        usb.engine.split_tx_mhz(),
        None,
        "a refusal requests nothing"
    );
}

/// The same for XIT: +9 kHz from 7.290 puts the transmitter on 7.299.
#[test]
fn a_remote_xit_is_judged_in_the_picked_phone_mode() {
    let mut auto = general_phone_on_40m(None);
    assert_eq!(
        attempt(&mut auto, xit_to_7299),
        Ok(()),
        "control: 7.299 LSB is inside a General's 40 m phone segment"
    );
    let mut usb = general_phone_on_40m(Some("USB"));
    assert_eq!(
        attempt(&mut usb, xit_to_7299),
        Err(Reason::OutsidePrivileges),
        "7.299 USB transmits across the 7.300 band edge"
    );
    assert_eq!(
        usb.engine.take_xit_apply(),
        None,
        "a refusal requests nothing"
    );
}

#[test]
fn values_the_page_did_not_display_or_cannot_reach_are_refused() {
    let mut s = Station::new(OperatingMode::Digital);
    let connection = link(&s);
    let permit = s.authority.permit(unexpired_deadline()).unwrap();
    let e = &mut s.engine;
    assert_eq!(
        e.queue_remote_split(Some(14.075), Some(14.076), connection, &permit),
        Err(Reason::ContextChanged)
    );
    assert_eq!(
        e.queue_remote_split(None, Some(7.076), connection, &permit),
        Err(Reason::InvalidAction)
    );
    assert_eq!(
        e.queue_remote_split(None, None, connection, &permit),
        Err(Reason::InvalidAction)
    );
    assert_eq!(
        e.queue_remote_rit(5, 20, connection, &permit),
        Err(Reason::ContextChanged)
    );
    assert_eq!(
        e.queue_remote_xit(0, 10_000, connection, &permit),
        Err(Reason::InvalidAction)
    );
    assert_eq!(
        e.queue_remote_vfo(true, false, connection, &permit),
        Err(Reason::ContextChanged)
    );
    // VFO selection under a split would change which frequency transmits.
    e.split_tx_mhz = Some(14.076);
    assert_eq!(
        e.queue_remote_vfo(false, true, connection, &permit),
        Err(Reason::StationBusy)
    );
    e.split_tx_mhz = None;
    e.observed_split = Some((true, Some(14_076_000), crate::engine::now_unix_secs()));
    assert_eq!(
        e.queue_remote_vfo(false, true, connection, &permit),
        Err(Reason::StationBusy)
    );
    assert_eq!(e.take_vfo_apply(), None);
}

/// A browser's B locks transmit until the radio says that it transmits on B. Where it answers that it
/// is on A, A is what the page shows, and pressing A must still go through: it ends the lock.
#[test]
fn a_browser_s_a_ends_the_lock_of_a_b_press_with_a_on_the_page() {
    let mut s = Station::new(OperatingMode::Digital);
    let a: Attempt = |e, c, p| e.queue_remote_vfo(false, false, c, p);
    assert_eq!(attempt(&mut s, a), Err(Reason::InvalidAction), "control");
    assert!(s.engine.tx_allowed(), "scene");
    attempt(&mut s, vfo).unwrap();
    assert!(!s.engine.tx_allowed(), "locked at the press");
    assert_eq!(s.engine.take_vfo_apply(), Some(true));
    s.engine
        .vfo_select_written(true, crate::engine::VfoSelect::Taken);
    s.engine.observe_rig_vfo(false);
    assert!(!s.engine.tx_allowed());
    attempt(&mut s, a).unwrap();
    assert_eq!(s.engine.take_vfo_apply(), Some(false));
    s.engine
        .vfo_select_written(false, crate::engine::VfoSelect::Taken);
    let dial = s.engine.settings().dial_hz();
    s.engine.vfo_dial_read(dial);
    assert!(s.engine.tx_allowed());
}

/// A radio with no XIT refuses a browser's XIT as unsupported, and nothing is queued. The
/// IC-9700 has none (Icom A7508-3EX-4 lists RIT and no ΔTX); the same request on an IC-7610 is
/// admitted, which is what makes this a capability refusal rather than a station that refuses.
#[test]
fn a_radio_with_no_xit_refuses_a_browser_xit_and_queues_nothing() {
    for (model, want, queued) in [
        (3081, Err(Reason::UnsupportedAction), None), // IC-9700
        (3078, Ok(()), Some(20)),                     // IC-7610
    ] {
        let mut s = Station::new(OperatingMode::Digital);
        s.engine.settings.rig_model = model;
        assert_eq!(attempt(&mut s, xit), want, "model {model}");
        assert_eq!(s.engine.take_xit_apply(), queued, "model {model}");
    }
}

/// While a split change waits for the radio to stop transmitting, going back to the split the radio has
/// is a change, and takes its place.
#[test]
fn going_back_to_the_standing_split_replaces_a_change_that_waits() {
    let mut s = Station::new(OperatingMode::Digital);
    let connection = link(&s);
    let permit = s.authority.permit(unexpired_deadline()).unwrap();
    let e = &mut s.engine;
    e.hold_split_changes(true);
    e.queue_remote_split(None, Some(14.076), connection, &permit)
        .unwrap();
    let permit = s.authority.permit(unexpired_deadline()).unwrap();
    let e = &mut s.engine;
    e.queue_remote_split(None, None, connection, &permit)
        .unwrap();
    e.hold_split_changes(false);
    assert_eq!(e.take_split_request(), Some(None));
}

/// A split the Remote page presses on is the operator's press, as the station's own SPLIT is: the
/// radio loop asks the radio which receiver is selected before it goes (#698), and when that
/// changed at the radio it is taken back and said. The page names no receiver, so it is judged by
/// the radio's answer alone. Split off carries no frequency, and is never held back.
#[test]
fn a_remote_split_on_is_checked_with_the_radio_like_the_station_s_own_press() {
    let mut s = Station::new(OperatingMode::Digital);
    attempt(&mut s, split).unwrap();
    let e = &mut s.engine;
    assert!(e.split_press_waiting(), "asked about before it goes");
    assert_eq!(e.split_press_seen_on(), None, "the page names no receiver");
    let said = e.snapshot().radio.split_dropped_tick;
    e.drop_split_press(crate::engine::RetuneDropped::ReceiverMoved);
    assert_eq!(e.take_split_request(), None, "nothing of it is sent");
    assert_eq!(e.split_tx_mhz, None, "the split is what it was before");
    assert_eq!(e.snapshot().radio.split_dropped_tick, said + 1, "and said");

    let mut s = Station::new(OperatingMode::Digital);
    s.engine.split_tx_mhz = Some(14.076);
    let connection = link(&s);
    let permit = s.authority.permit(unexpired_deadline()).unwrap();
    let e = &mut s.engine;
    e.queue_remote_split(Some(14.076), None, connection, &permit)
        .unwrap();
    assert!(!e.split_press_waiting(), "split off is not held back");
    assert_eq!(e.take_split_request(), Some(None));
}
