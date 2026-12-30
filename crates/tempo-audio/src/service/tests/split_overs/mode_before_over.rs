//! ⛔ EACH OVER GOES OUT IN THE MODE NEXUS WORKS IN, whatever mode the radio was put in by hand.
//!
//! The mode key on the radio (or another program on it) moves the mode while the FT screens
//! receive, and that hand stands: nothing is written while receiving. But the next over is
//! Nexus's, and went out in the hand's mode: LSB pressed during an FT8 run sent every over after it
//! on the wrong sideband, where nobody decodes it, and the licence check judged the mode Nexus
//! shows. WSJT-X 3.0.2 puts its own mode back at the start of the over, ahead of PTT
//! (`widgets/mainwindow.cpp:7809`, `setRig`, then `:7855`, `transceiver_ptt (true)`;
//! `Configuration.cpp:5116`, `set_cached_mode`; `Transceiver/TransceiverBase.cpp`, `set`: the mode
//! asked for against the one last read from the radio), and does not key when the radio refuses it.
//!
//! The scenes are [`super`]'s: the real `RadioLoop::step`, a 20 ms tick at a time, on a rigctld and
//! on an IC-7300 behind Nexus's own CI-V daemon.

use super::*;

/// Long enough for two of the loop's mode reads, which come every 3 s.
const TWO_READS: usize = 350;

/// Tick until the radio goes from receiving to keyed, at most `secs`: the writes of the tick that
/// keyed it, up to the key, and every write while it received before that tick. An over whose build
/// waited for the modem past the end of its period, which a decode in another test can cause, is
/// keyed and unkeyed in one tick, and was a key all the same. A key gone again in a tick that took
/// less than the period is none.
fn to_the_next_key<R: Radio>(b: &mut Bench<R>, secs: usize) -> Option<(Vec<String>, Vec<String>)> {
    let mut before = Vec::new();
    for _ in 0..secs * 50 {
        let (was, began) = (b.radio.keyed(), std::time::Instant::now());
        let mut writes = b.ticks(1);
        // The tick's own 20 ms: how far into the period it can have begun.
        let took_secs = began.elapsed().as_secs_f64() + 0.02;
        let past_its_period = took_secs >= b.engine.lock().unwrap().active_slot_secs();
        let keyed = !was && (b.radio.keyed() || past_its_period);
        if let Some(at) = writes.iter().position(|l| keyed && is_key(l)) {
            writes.truncate(at + 1);
            return Some((writes, before));
        }
        if !was {
            before.extend(writes);
        }
    }
    None
}

/// Tick until the radio is unkeyed, then a second more.
fn to_the_unkey<R: Radio>(b: &mut Bench<R>) {
    for _ in 0..2_000 * 50 {
        if !b.radio.keyed() {
            b.ticks(50);
            return;
        }
        b.ticks(1);
    }
    panic!("the over never ended");
}

/// Only the writes that set a mode.
fn modes(writes: &[String]) -> Vec<&str> {
    writes
        .iter()
        .map(String::as_str)
        .filter(|l| l.starts_with("M ") || l.starts_with("06 ") || l.starts_with("26 "))
        .collect()
}

fn hand(b: &Bench<Hamlib>, mode: &'static str) {
    b.radio.vfos.lock().unwrap().hand_mode = Some(mode);
}

fn mode_at_keys(b: &Bench<Hamlib>) -> Vec<String> {
    b.radio.vfos.lock().unwrap().mode_at_key.clone()
}

/// The first CQ keyed and over, and two mode reads since: the link has shown the radio's mode.
fn after_the_first_over(split: SplitMode) -> Bench<Hamlib> {
    let mut b = hamlib_bench(split, 1441.0, None);
    to_the_next_key(&mut b, 60).expect("premise: the first over keys");
    to_the_unkey(&mut b);
    b
}

/// ⭐ THE FAULT, THROUGH HAMLIB. TX on, a CQ run on FT8, LSB pressed at the radio while it
/// receives. Nothing is written while receiving; the next over writes DATA-U and the dial, then
/// keys. The over after that, the radio in the right mode again, writes nothing but the key.
#[test]
fn through_hamlib_lsb_pressed_at_the_radio_is_taken_back_before_the_next_over() {
    let mut b = after_the_first_over(SplitMode::None);
    hand(&b, "LSB");
    let (key, rx) = to_the_next_key(&mut b, 40).expect("the second over keys");
    assert_eq!(modes(&rx), [""; 0], "the hand stands while receiving");
    assert_eq!(key, ["M PKTUSB -1", "F 14074000", "T 1"]);
    to_the_unkey(&mut b);
    let (key, rx) = to_the_next_key(&mut b, 40).expect("the third over keys");
    assert_eq!((modes(&rx), key), (vec![], vec!["T 1".to_string()]));
    assert_eq!(mode_at_keys(&b), ["PKTUSB"; 3]);
}

/// ⭐ THE FAULT, ON NEXUS'S OWN ICOM LINK: LSB (`04` reads `00`) is taken back to USB with DATA on.
#[test]
fn on_an_ic7300_lsb_pressed_at_the_radio_is_taken_back_before_the_next_over() {
    let mut b = civ_bench(0x94, IcomModel::Ic7300, 3073, SplitMode::None, 1441.0);
    to_the_next_key(&mut b, 60).expect("premise: the first over keys");
    to_the_unkey(&mut b);
    {
        let mut r = b.radio.regs.lock().unwrap();
        assert_eq!((r.main_mode, r.data_mode), (0x01, true), "premise: USB-D");
        (r.main_mode, r.data_mode) = (0x00, false);
    }
    let (key, rx) = to_the_next_key(&mut b, 40).expect("the second over keys");
    assert_eq!(modes(&rx), [""; 0], "the hand stands while receiving");
    {
        let r = b.radio.regs.lock().unwrap();
        assert_eq!((r.main_mode, r.data_mode), (0x01, true), "{key:?}");
        assert_eq!(r.main_hz, FT8_DIAL);
    }
    assert_eq!(key, ["26 00 01 01 01", "05 14074000", "1C 00 01"]);
    to_the_unkey(&mut b);
    let (key, rx) = to_the_next_key(&mut b, 40).expect("the third over keys");
    assert_eq!((modes(&rx), key), (vec![], vec!["1C 00 01".to_string()]));
}

/// Send `tier`'s over at this station's next slot, or with `now` at once inside its own, without a
/// click that sets the radio's mode by itself (Call CQ does).
fn ask_for_an_over<R: Radio>(b: &Bench<R>, tier: Tier, now: bool) {
    let mut e = b.engine.lock().unwrap();
    match tier {
        Tier::Js8 => {
            e.js8_send(None, "TEST".into()).unwrap();
        }
        _ => e.udp_free_text("TNX BOB 73", true).unwrap(),
    }
    if !now {
        let _ = e.take_immediate_tx();
    }
}

/// A station on `tier` with nothing to send.
fn station_on(tier: Tier) -> Arc<Mutex<Engine>> {
    let engine = Arc::new(Mutex::new(Engine::new("KD9TAW", "EN52", 0)));
    {
        let mut e = engine.lock().unwrap();
        e.set_license_class("extra");
        let mut s = e.settings().clone();
        s.beacon_tx_percent = 100;
        s.beacon_power_dbm = 37;
        e.apply_settings(s);
        if tier == Tier::Js8 {
            e.js8_enter();
        } else {
            e.set_tier(tier);
        }
        if !tier.is_chat() && !matches!(tier, Tier::Js8 | Tier::Wspr | Tier::Fst4w) {
            e.set_mode("qso-monitor").unwrap();
        }
        e.set_frequency(14.074, "20m", "USB");
    }
    engine
}

/// ⭐ EVERY SLOT MODE ALIKE, and only for an over: LSB pressed while TX is armed with nothing to send
/// writes nothing for two periods, and the over sent then writes the mode first. The beacons have no
/// idle: armed, they send, so theirs is a later over.
#[test]
fn every_slot_mode_takes_its_mode_back_before_its_over_and_not_sooner() {
    let mut wrong = Vec::new();
    for tier in [
        Tier::Ft8,
        Tier::Ft4,
        Tier::Ft2,
        Tier::TempoFast,
        Tier::TempoDeep,
        Tier::Js8,
        Tier::Q65,
        Tier::Fst4,
        Tier::Msk144,
        Tier::Wspr,
        Tier::Fst4w,
    ] {
        let beacon = matches!(tier, Tier::Wspr | Tier::Fst4w);
        let mut b = hamlib_bench_on(station_on(tier), FT8_DIAL, None);
        let period = b.engine.lock().unwrap().active_slot_secs().ceil() as usize;
        b.engine.lock().unwrap().set_tx_enabled(true);
        if beacon {
            for _ in 0..3 {
                to_the_next_key(&mut b, 3 * period).expect("premise: the first beacons key");
                to_the_unkey(&mut b);
            }
            hand(&b, "LSB");
        } else {
            // The first armed boundary writes the mode once, as after any launch.
            b.ticks(3 * period * 50 + TWO_READS);
            hand(&b, "LSB");
            let idle = b.ticks(2 * period * 50 + TWO_READS);
            assert_eq!(idle, [""; 0], "{tier:?}: armed with nothing to send");
            ask_for_an_over(&b, tier, false);
        }
        let Some((key, _)) = to_the_next_key(&mut b, 5 * period + 5) else {
            wrong.push(format!("{tier:?}: premise: no over"));
            continue;
        };
        if mode_at_keys(&b).last().unwrap() != "PKTUSB"
            || key != ["M PKTUSB -1", "F 14074000", "T 1"]
        {
            wrong.push(format!("{tier:?}: {:?} {key:?}", mode_at_keys(&b)));
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// What the operator picked is what goes back: with "Data modes use plain SSB" on, plain USB.
#[test]
fn with_plain_ssb_picked_the_over_goes_back_to_plain_usb() {
    let engine = cq_engine(SplitMode::None, 1441.0, |s| s.data_modes_plain_ssb = true);
    let mut b = hamlib_bench_on(engine, FT8_DIAL, None);
    to_the_next_key(&mut b, 60).expect("premise: the first over keys");
    to_the_unkey(&mut b);
    hand(&b, "LSB");
    let (key, _) = to_the_next_key(&mut b, 40).expect("the second over keys");
    assert_eq!(key, ["M USB -1", "F 14074000", "T 1"]);
    assert_eq!(mode_at_keys(&b)[1], "USB");
}

/// With no CAT (Rig None) there is no mode to read or write: the overs go out, and nothing is owed.
#[test]
fn with_no_cat_nothing_is_owed_and_the_overs_go_out() {
    let mut b = hamlib_bench(SplitMode::None, 1441.0, None);
    b.rig = Rig::vox();
    let mut overs = 0;
    for _ in 0..90 * 50 {
        let was = b.state.tx_until_ms.is_some();
        b.ticks(1);
        overs += usize::from(!was && b.state.tx_until_ms.is_some());
        assert!(!b.state.mode_adopted_unwritten);
    }
    assert!(overs >= 2, "{overs}");
    assert_eq!(b.radio.sent(), [""; 0]);
}

/// ⛔ NEVER INTO A KEYED RADIO: LSB pressed in the middle of an over writes nothing until the next
/// one, which takes it back.
#[test]
fn a_mode_pressed_during_an_over_is_written_only_before_the_next_one() {
    let mut b = hamlib_bench(SplitMode::None, 1441.0, None);
    to_the_next_key(&mut b, 60).expect("premise: the first over keys");
    b.ticks(100);
    hand(&b, "LSB");
    let mut keyed = Vec::new();
    while b.radio.keyed() {
        keyed.extend(b.ticks(1));
    }
    assert_eq!(keyed, ["T 0"], "under the over");
    let (key, _) = to_the_next_key(&mut b, 40).expect("the second over keys");
    assert_eq!(key, ["M PKTUSB -1", "F 14074000", "T 1"]);
}

/// The hand that puts the right mode back itself owes nothing, and neither does a radio that reads
/// its DATA mode as the plain sideband.
#[test]
fn a_radio_in_the_right_mode_gets_nothing_before_an_over() {
    let mut b = after_the_first_over(SplitMode::None);
    hand(&b, "LSB");
    b.ticks(200);
    hand(&b, "PKTUSB");
    let (key, rx) = to_the_next_key(&mut b, 40).expect("the second over keys");
    assert_eq!((modes(&rx), key), (vec![], vec!["T 1".to_string()]));

    // A TS-590SG, whose read-back of the DATA mode is not to be believed.
    let engine = cq_engine(SplitMode::None, 1441.0, |s| s.rig_model = 2037);
    let mut b = hamlib_bench_on(engine, FT8_DIAL, None);
    b.state = loop_state_for(&b.engine);
    (b.state.rx_ranges_probed, b.state.tuner_probed) = (true, true);
    b.radio.vfos.lock().unwrap().m_reads = Some("USB");
    for over in 0..4 {
        let (key, rx) = to_the_next_key(&mut b, 60).expect("the over keys");
        assert_eq!(key, ["T 1"], "over {over}");
        assert!(over == 0 || modes(&rx).is_empty(), "over {over}: {rx:?}");
        to_the_unkey(&mut b);
    }
}

/// A link that stops telling the truth (the radio in DATA-U, `m` stuck on LSB) costs two overs
/// their extra lines, not every one.
#[test]
fn a_link_that_misreports_the_mode_is_believed_twice_and_no_more() {
    let mut b = after_the_first_over(SplitMode::None);
    b.radio.vfos.lock().unwrap().m_reads = Some("LSB");
    let mut wrote = Vec::new();
    for _ in 0..5 {
        let (key, _) = to_the_next_key(&mut b, 40).expect("the over keys");
        wrote.push(modes(&key).len());
        to_the_unkey(&mut b);
    }
    assert_eq!(wrote, [1, 1, 0, 0, 0]);
}

/// ⛔ A RADIO THAT DOES NOT TAKE THE MODE IS NOT KEYED IN THE WRONG ONE: TX halts with the reason on
/// screen, as WSJT-X stops on a rig failure, and the licence check stands for every over keyed.
#[test]
fn an_over_whose_mode_the_radio_refuses_is_not_keyed_and_tx_halts() {
    let mut b = after_the_first_over(SplitMode::None);
    hand(&b, "LSB");
    b.ticks(TWO_READS);
    b.radio.vfos.lock().unwrap().refuse_m = true;
    assert_eq!(to_the_next_key(&mut b, 40), None);
    let e = b.engine.lock().unwrap();
    assert!(!e.tx_enabled(), "TX halted");
    let why = e.snapshot().radio.slot_key_refused.expect("the reason");
    assert!(why.why.contains("PKTUSB"), "{why:?}");
    assert!(why.mode_failed, "told as a refused PTT: {why:?}");
}

/// The same when the radio takes the mode and refuses the dial after it (a memory channel).
#[test]
fn an_over_whose_dial_the_radio_refuses_after_the_mode_says_the_same() {
    let mut b = after_the_first_over(SplitMode::None);
    hand(&b, "LSB");
    b.ticks(TWO_READS);
    b.radio.vfos.lock().unwrap().refuse_f = 1000;
    assert_eq!(to_the_next_key(&mut b, 40), None);
    let e = b.engine.lock().unwrap();
    assert!(!e.tx_enabled(), "TX halted");
    let why = e.snapshot().radio.slot_key_refused.expect("the reason");
    assert!(
        why.mode_failed && why.why.contains("14.0740 MHz"),
        "{why:?}"
    );
}

/// A satellite pass drives its own modes: LSB on the radio during one is not Nexus's to take back,
/// and the over writes nothing but its key.
#[test]
fn during_a_satellite_pass_the_radios_mode_is_left_alone() {
    let mut b = after_the_first_over(SplitMode::None);
    b.engine.lock().unwrap().set_sat_pass_engaged(true);
    b.ticks(50);
    assert!(b.state.sat_pass_engaged, "premise: the loop has the pass");
    hand(&b, "LSB");
    let (key, rx) = to_the_next_key(&mut b, 40).expect("the second over keys");
    assert_eq!((modes(&rx), key), (vec![], vec!["T 1".to_string()]));
    assert_eq!(
        mode_at_keys(&b)[1],
        "LSB",
        "premise: the radio was moved by hand"
    );
}

/// The first mode read after Nexus wrote the mode can still be Hamlib's cache: it owes nothing. The
/// read after it is believed.
#[test]
fn the_first_mode_read_after_a_mode_write_owes_nothing() {
    let mut b = after_the_first_over(SplitMode::None);
    hand(&b, "LSB");
    let (key, _) = to_the_next_key(&mut b, 40).expect("the second over keys");
    assert_eq!(
        modes(&key),
        ["M PKTUSB -1"],
        "premise: Nexus wrote the mode"
    );
    b.radio.vfos.lock().unwrap().m_reads = Some("LSB");
    let written = b.rig.mode_writes;
    assert_ne!(b.state.mode_watch.writes, written, "premise: not read yet");
    let mut ticks_to = |seen: &dyn Fn(&Bench<Hamlib>) -> bool, what: &str| {
        for _ in 0..40 * 50 {
            b.ticks(1);
            if seen(&b) {
                return b.state.mode_adopted_unwritten;
            }
        }
        panic!("{what}");
    };
    let first = ticks_to(&|b| b.state.mode_watch.writes == written, "no first read");
    assert!(!first, "the first read was believed");
    ticks_to(
        &|b| b.state.mode_adopted_unwritten,
        "control: the second read is not believed either",
    );
}

/// Split Operation moves the TX dial after the mode and the RX dial went out, so its shift stands.
#[test]
fn the_mode_goes_ahead_of_split_operations_tx_dial() {
    for (split, want) in [
        (
            SplitMode::FakeIt,
            vec!["M PKTUSB -1", "F 14074000", "F 14073500", "T 1"],
        ),
        (
            SplitMode::Rig,
            vec![
                "M PKTUSB -1",
                "F 14074000",
                "I 14073500",
                "X PKTUSB -1",
                "S 1 VFOB",
                "T 1",
            ],
        ),
    ] {
        let mut b = after_the_first_over(split);
        hand(&b, "LSB");
        let (key, _) = to_the_next_key(&mut b, 40).expect("the second over keys");
        assert_eq!(key, want, "{split:?}");
        let on = *b.radio.vfos.lock().unwrap().tx_at_key.last().unwrap();
        assert_eq!(on, 14_073_500, "{split:?}: where it transmitted");
    }
}

/// An FT8 station whose radio has shown the mode, TX armed with nothing to send, 3 s into its own
/// slot; `before` is done while it receives, two mode reads earlier.
fn inside_our_slot(split: SplitMode, before: impl FnOnce(&mut Bench<Hamlib>)) -> Bench<Hamlib> {
    let engine = station_on(Tier::Ft8);
    {
        let mut e = engine.lock().unwrap();
        let mut s = e.settings().clone();
        s.split_mode = split;
        e.apply_settings(s);
        e.set_tx_offset(1441.0);
        e.set_tx_enabled(true);
    }
    let mut b = hamlib_bench_on(engine, FT8_DIAL, None);
    b.ticks(2_000);
    before(&mut b);
    b.ticks(TWO_READS);
    b.step_to_cycle_ms(3_000.0);
    b
}

/// A late start (an over asked for inside this station's own slot) writes the mode ahead of its key
/// too, and ahead of Split Operation's TX dial.
#[test]
fn a_late_start_takes_the_mode_back_before_its_key() {
    for split in [SplitMode::None, SplitMode::FakeIt] {
        let mut b = inside_our_slot(split, |b| hand(b, "LSB"));
        ask_for_an_over(&b, Tier::Ft8, true);
        let (key, _) = to_the_next_key(&mut b, 1).expect("the late start keys");
        let mut want = vec!["M PKTUSB -1", "F 14074000"];
        want.extend((split == SplitMode::FakeIt).then_some("F 14073500"));
        want.push("T 1");
        assert_eq!(key, want, "{split:?}");
        assert_eq!(mode_at_keys(&b), ["PKTUSB"]);
    }
}

/// ⛔ A Stop TX pressed while the radio takes the mode keys nothing.
#[test]
fn stop_tx_pressed_during_the_mode_write_keys_nothing() {
    let mut b = after_the_first_over(SplitMode::None);
    hand(&b, "LSB");
    b.ticks(TWO_READS);
    b.step_to_cycle_ms(29_900.0);
    b.radio.vfos.lock().unwrap().line_delay_ms = 100;
    let stop = b.engine.lock().unwrap().stop_tx_handle();
    let peer = b.radio.peer.lines.clone();
    let from = peer.lock().unwrap().len();
    let presser = std::thread::spawn(move || {
        let end = std::time::Instant::now() + Duration::from_secs(20);
        while std::time::Instant::now() < end
            && !peer.lock().unwrap()[from..]
                .iter()
                .any(|l| l.starts_with("M "))
        {
            std::thread::sleep(Duration::from_millis(2));
        }
        stop.press();
    });
    let key = to_the_next_key(&mut b, 1);
    presser.join().unwrap();
    assert_eq!(key, None);
}

/// ⛔ An owed mode is held back from a radio already keyed: by Nexus, by an over's hold, or by the
/// operator's own hand on the PTT.
#[test]
fn an_owed_mode_is_not_offered_to_a_keyed_radio() {
    let mut b = after_the_first_over(SplitMode::None);
    b.state.mode_adopted_unwritten = true;
    let t = b.t;
    assert!(b.state.owed_mode(&b.rig, t).is_some(), "control: receiving");
    b.rig.keyed = true;
    assert!(b.state.owed_mode(&b.rig, t).is_none(), "keyed by Nexus");
    b.rig.keyed = false;
    b.state.tx_until_ms = Some(t + 1_000.0);
    assert!(b.state.owed_mode(&b.rig, t).is_none(), "an over's hold");
    b.state.tx_until_ms = None;
    b.state.manual_ptt_applied = true;
    assert!(b.state.owed_mode(&b.rig, t).is_none(), "the operator's PTT");
}
