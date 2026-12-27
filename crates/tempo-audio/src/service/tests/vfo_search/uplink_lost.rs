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
    if s.may_key() || !s.engine.lock().unwrap().snapshot().radio.tx_on_downlink {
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

/// Where Nexus cannot set the uplink the operator does, in the radio's own satellite mode or by hand: a
/// mapping the radio cannot carry (an IC-9700 behind Hamlib on two bands), and a station with no CAT.
/// Nothing is locked there, before SPLIT off or after it, nor by the corrections.
#[test]
fn an_uplink_nexus_cannot_set_leaves_the_operator_the_key() {
    const TWO_BANDS: Transponder = Transponder {
        uplink_centre_hz: 435_300_000,
        ..ISS
    };
    for no_cat in [false, true] {
        let mut s = Session::new(RADIOS[0]);
        if no_cat {
            s.rig = Rig::vox();
            s.state.cat_ok = None;
        }
        let clock = s.clock_ms;
        s.go(6, |e| {
            let bird = if no_cat { ISS } else { TWO_BANDS };
            e.set_sat_transponder(Some(("bird|t".into(), 0, bird)));
            e.sat_tune_nominal(FM_BIRD, clock);
            e.set_sat_pass_engaged(true);
        });
        assert!(s.engine.lock().unwrap().sat_doppler_legs().uplink, "scene");
        assert!(s.may_key(), "picked, no CAT {no_cat}");
        for _ in 0..3 {
            s.play(&[("correction", 5)]);
            assert!(s.may_key(), "a correction, no CAT {no_cat}");
        }
        split_off(&mut s);
        assert!(s.may_key(), "SPLIT off, no CAT {no_cat}");
    }
}
