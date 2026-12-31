//! ⛔ A NEW SATELLITE WHOSE UPLINK NEVER REACHED THE RADIO NEVER OPENS TRANSMIT ON THE DOWNLINK: refused,
//! not answered, the link lost or the radio changed between the pick and the uplink; before SPLIT off,
//! after it, and once the radio answers again. SPLIT on is the way out of every one.

use super::*;

const LOST: [(&str, Option<(char, Fault)>); 9] = [
    ("split refused", Some(('S', Fault::Refused))),
    ("split not answered", Some(('S', Fault::LostNotTaken))),
    ("split taken, no answer", Some(('S', Fault::LostTaken))),
    ("uplink refused", Some(('I', Fault::Refused))),
    ("uplink not answered", Some(('I', Fault::LostNotTaken))),
    ("uplink taken, no answer", Some(('I', Fault::LostTaken))),
    ("link lost", None),
    ("radio changed", None),
    ("nothing", None),
];

/// Never open on the downlink, whatever is judged. `Some(why)` where it is.
fn on_the_downlink(s: &Session, when: &str) -> Option<String> {
    let tx = s.transmits_on().0;
    let open = s.may_key() && tx.abs_diff(ISS.downlink_centre_hz) < 2 * NEAR_HZ;
    open.then(|| format!("{when}: open on {tx}"))
}

fn vfos(s: &Session) -> Option<Arc<Mutex<Vfos>>> {
    match &s.on {
        On::Hamlib(v, _) => Some(Arc::clone(v)),
        On::Civ(..) => None,
    }
}

fn split_off(s: &mut Session) {
    s.go(30, |e| e.request_operator_split(None).unwrap());
}

fn lost(index: usize, second: bool, (how, fault): (&str, Option<(char, Fault)>)) -> Vec<String> {
    let mut s = Session::new(RADIOS[index]);
    if second {
        s.play(&[("pick", 12), ("correction", 5), ("pass over", 12)]);
    }
    let v = vfos(&s);
    if let Some(v) = &v {
        let mut v = v.lock().unwrap();
        (v.always, v.off) = (fault, how == "link lost");
    }
    s.play(&[("pick", 0)]);
    if how == "radio changed" {
        let mut e = s.engine.lock().unwrap();
        let first = e.settings().active_radio;
        let other = e.add_radio();
        e.set_active_radio(other);
        e.set_active_radio(first);
    }
    let mut bad = Vec::new();
    for _ in 0..30 {
        s.go(1, |_| {});
        bad.extend(on_the_downlink(&s, "picked"));
    }
    split_off(&mut s);
    bad.extend(on_the_downlink(&s, "SPLIT off"));
    if s.may_key() {
        bad.push("SPLIT off opens transmit".into());
    }
    if let Some(v) = &v {
        let mut v = v.lock().unwrap();
        (v.always, v.off) = (None, false);
    }
    s.go(40, |_| {});
    split_off(&mut s);
    bad.extend(on_the_downlink(&s, "it answers, SPLIT off"));
    if s.may_key()
        || !s
            .engine
            .lock()
            .unwrap()
            .snapshot()
            .radio
            .tx_sat_uplink_missing
    {
        bad.push("it answers, SPLIT off: not locked with the reason".into());
    }
    s.keyed = 0;
    s.play(&[("SPLIT on", 40), ("ptt", 6)]);
    let tx = s.over_on;
    if !s.may_key() || tx.abs_diff(ISS.uplink_centre_hz) > 2 * NEAR_HZ {
        bad.push(format!("SPLIT on does not open it: last keyed on {tx}"));
    }
    bad.dedup();
    let bird = if second { "second" } else { "first" };
    bad.iter()
        .map(|b| format!("{:?}, {bird} satellite, {how}: {b}", s.radio))
        .collect()
}

#[test]
fn a_new_satellite_whose_uplink_is_lost_never_opens_on_the_downlink() {
    let mut threads = Vec::new();
    for index in 0..RADIOS.len() {
        for second in [false, true] {
            threads.push(std::thread::spawn(move || {
                LOST.into_iter()
                    // The faults are the Hamlib radio's.
                    .filter(|(how, _)| index < 8 || ["radio changed", "nothing"].contains(how))
                    .flat_map(|l| lost(index, second, l))
                    .collect::<Vec<_>>()
            }));
        }
    }
    let bad: Vec<String> = threads
        .into_iter()
        .flat_map(|t| t.join().unwrap())
        .collect();
    assert!(bad.is_empty(), "{}:\n{}", bad.len(), bad.join("\n"));
}

/// Up on 70 cm and down on 2 m, which no A/B split of the Icoms with Main and Sub can be.
const TWO_BANDS: Transponder = Transponder {
    uplink_centre_hz: 435_300_000,
    ..ISS
};

/// Radios that cannot carry "Main = downlink, Sub = uplink" are locked with it chosen, the right uplink set
/// by hand or not, and "Downlink only" opens them.
#[test]
fn a_mapping_the_radio_cannot_carry_is_locked_with_a_way_out() {
    // FT-991, TS-2000, FT-847, and an IC-905 behind Hamlib.
    for model in [1035, 2014, 1001, 3090] {
        let mut s = Session::new(Radio {
            model,
            civ: false,
            map: SatVfoMap::MainDownSubUp,
        });
        let clock = s.clock_ms;
        s.go(20, |e| {
            e.set_sat_transponder(Some(("bird|t".into(), 0, TWO_BANDS)));
            e.sat_tune_nominal(FM_BIRD, clock);
            e.set_sat_pass_engaged(true);
        });
        assert!(!s.may_key(), "{model}");
        let radio = s.engine.lock().unwrap().snapshot().radio;
        assert!(radio.tx_sat_uplink_missing, "{model}");
        s.go(20, |e| {
            e.confirm_sat_uplink(None, Some(SatVfoMap::DownlinkOnly))
        });
        assert!(s.may_key(), "{model}: downlink only");
    }
}

/// ⛔ Where Nexus cannot set the uplink of a radio it controls (an IC-910 on two bands) transmit is
/// locked with the reason, and "Downlink only" opens it: the operator's uplink, set by hand, is then
/// theirs. With no rig control nothing is locked. A link that is down is not "no rig control".
#[test]
fn an_uplink_nexus_cannot_set_is_locked_and_without_rig_control_it_is_not() {
    for (what, locks) in [("two bands", true), ("link down", true), ("no CAT", false)] {
        let mut s = Session::new(RADIOS[if what == "two bands" { 2 } else { 6 }]);
        if what != "two bands" {
            // As a radio that does not answer at the start leaves it.
            if let Some(v) = vfos(&s).filter(|_| what == "link down") {
                v.lock().unwrap().off = true;
            }
            s.rig = Rig::vox();
            s.state.cat_ok = (what == "link down").then_some(false);
        }
        if what == "no CAT" {
            let mut e = s.engine.lock().unwrap();
            let mut set = e.settings().clone();
            set.rig_model = 0;
            e.apply_settings(set);
        }
        let clock = s.clock_ms;
        s.go(6, |e| {
            let bird = if what == "two bands" { TWO_BANDS } else { ISS };
            e.set_sat_transponder(Some(("bird|t".into(), 0, bird)));
            e.sat_tune_nominal(FM_BIRD, clock);
            e.set_sat_pass_engaged(true);
        });
        assert!(s.engine.lock().unwrap().sat_doppler_legs().uplink, "scene");
        let said = || {
            let e = s.engine.lock().unwrap();
            (
                e.other_dial_lock_text(),
                e.split_unknown(),
                e.tx_freq_verdict(),
            )
        };
        assert_eq!(s.may_key(), !locks, "picked, {what}: {:?}", said());
        for _ in 0..3 {
            s.play(&[("correction", 5)]);
            assert_eq!(s.may_key(), !locks, "a correction, {what}");
        }
        split_off(&mut s);
        assert_eq!(s.may_key(), !locks, "SPLIT off, {what}");
        if what == "two bands" {
            assert!(
                s.engine
                    .lock()
                    .unwrap()
                    .snapshot()
                    .radio
                    .tx_sat_uplink_missing
            );
            s.go(20, |e| {
                e.confirm_sat_uplink(None, Some(SatVfoMap::DownlinkOnly))
            });
            assert!(s.may_key(), "downlink only");
        }
    }
}
