//! ⛔ WHAT THE WORDS OF THE LOCK TELL THE OPERATOR TO DO OPENS IT. The radio goes on refusing the uplink of
//! the bird held, or leaves it unanswered: every way out the words name, one after the other, and
//! where the next key goes then.

use super::*;

const FAULTS: [(&str, char, Fault); 7] = [
    ("split refused", 'S', Fault::Refused),
    ("no split command", 'S', Fault::NoSuch),
    ("split not answered", 'S', Fault::LostNotTaken),
    ("split taken, not answered", 'S', Fault::LostTaken),
    ("uplink refused", 'I', Fault::Refused),
    ("uplink not answered", 'I', Fault::LostNotTaken),
    ("uplink taken, not answered", 'I', Fault::LostTaken),
];

fn take(s: &mut Session, way: &str) {
    s.go(40, |e| match way {
        "SPLIT on" => {
            let tx = e.settings().dial_mhz + 0.005;
            let _ = e.request_operator_split(Some(tx));
        }
        "let go" => e.set_sat_transponder(None),
        "tune away" => e.set_frequency(146.52, "2m", "FM"),
        _ => e.confirm_sat_uplink(None, Some(SatVfoMap::DownlinkOnly)),
    });
}

fn locked_words(s: &Session) -> String {
    let e = s.engine.lock().unwrap();
    e.other_dial_lock_text().unwrap_or_default()
}

fn refused(index: usize, way: &str, (how, verb, fault): (&str, char, Fault)) -> Vec<String> {
    let mut bad = Vec::new();
    for worked in [false, true] {
        let what = format!(
            "{} {how}, worked before {worked}, {way}",
            RADIOS[index].model
        );
        let mut s = Session::new(RADIOS[index]);
        if worked {
            s.play(&[("pick", 12), ("correction", 5)]);
            s.go(30, |e| e.request_operator_split(None).unwrap());
            assert!(locked_words(&s).contains("Turn SPLIT on"), "{what}: scene");
        }
        let radio = match &s.on {
            On::Hamlib(v, _) => Arc::clone(v),
            On::Civ(..) => panic!("scene"),
        };
        radio.lock().unwrap().always = Some((verb, fault));
        if !worked {
            s.play(&[("pick", 20)]);
        }
        s.play(&[("correction", 20)]);
        let words = locked_words(&s);
        if s.may_key()
            || !words.contains("did not take this satellite's uplink")
            || words.contains("Turn SPLIT on")
        {
            bad.push(format!("{what}: may key {}, says {words}", s.may_key()));
            continue;
        }
        take(&mut s, way);
        // A radio that confirms no split off either stays locked, with the CAT line saying so.
        let no_split_off = verb == 'S' && fault != Fault::NoSuch;
        let opens = way != "SPLIT on" && !no_split_off;
        if s.may_key() != opens {
            bad.push(format!("{what}: may key {}", s.may_key()));
        }
        if way != "SPLIT on" && no_split_off {
            let said = s.engine.lock().unwrap().cat_detail().to_string();
            if !said.contains("did not confirm split OFF") {
                bad.push(format!("{what}: the CAT line says {said}"));
            }
        }
        // It answers again: what the words say then opens it.
        radio.lock().unwrap().always = None;
        match way {
            "SPLIT on" => take(&mut s, way),
            _ if no_split_off => s.go(40, |e| e.set_frequency(146.55, "2m", "FM")),
            _ => {}
        }
        if !s.may_key() {
            bad.push(format!("{what}: it answers, and is still shut"));
        }
        let (tx, shown) = (
            s.transmits_on().0,
            s.engine.lock().unwrap().settings().dial_hz(),
        );
        let right = if way == "SPLIT on" {
            ISS.uplink_centre_hz
        } else {
            shown
        };
        if tx.abs_diff(right) > NEAR_HZ {
            bad.push(format!("{what}: it transmits on {tx}, not {right}"));
        }
    }
    bad
}

#[test]
fn every_way_out_the_words_name_opens_a_refused_uplink() {
    let mut threads = Vec::new();
    for index in [0usize, 3, 6, 7] {
        for way in ["SPLIT on", "let go", "tune away", "downlink only"] {
            threads.push(std::thread::spawn(move || {
                FAULTS
                    .into_iter()
                    .flat_map(|f| refused(index, way, f))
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
