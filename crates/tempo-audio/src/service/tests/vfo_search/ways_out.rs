//! ⛔ NO LOCK WITHOUT A WAY OUT. Every way this lock shuts, with every answer a radio may give and
//! everything that may be waiting behind it: it opens by itself, or the words on the screen, done as
//! they say, open it; and it is never open off the dial judged on the way.
//!
//! `WAYS_TABLE=1` prints the rows; `WAYS_ROW` runs those alone that hold it ("0 | B pressed | OK").

use super::*;

/// How the lock shuts.
const WAYS: [&str; 11] = [
    "B pressed",
    "A pressed after B",
    "split on, on B",
    "split off, on B",
    "a pass picked on B",
    "the first split after a connect",
    "A/B at the panel in a pass",
    "a reconnect behind B",
    "another radio and back, behind B",
    "B under a held key",
    "B under a tune",
];

/// What the radio answers, to the VFO select or to the split.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Answers {
    Ok,
    Always(char, Fault),
    LinkLost,
}
const ANSWERS: [(&str, Answers); 9] = [
    ("OK", Answers::Ok),
    ("slow", Answers::Always('V', Fault::Late)),
    ("nothing, taken", Answers::Always('V', Fault::LostTaken)),
    (
        "nothing, not taken",
        Answers::Always('V', Fault::LostNotTaken),
    ),
    ("refused", Answers::Always('V', Fault::Refused)),
    ("no such command", Answers::Always('V', Fault::NoSuch)),
    ("link lost, back in 8 s", Answers::LinkLost),
    ("split: nothing", Answers::Always('S', Fault::LostNotTaken)),
    ("split: refused", Answers::Always('S', Fault::Refused)),
];

/// What else is asked for in the same moment.
const WAITING: [(&str, &str); 4] = [
    ("nothing", ""),
    ("a split", "split"),
    ("a B press", "B"),
    ("an uplink", "pick"),
];

/// 200 ms each.
const SELF_STEPS: usize = 75;

struct Row {
    text: String,
    bad: Vec<String>,
}

impl Session {
    fn words(&self) -> String {
        self.engine
            .lock()
            .unwrap()
            .other_dial_lock_text()
            .unwrap_or_default()
    }

    fn vfos(&self) -> Option<Arc<Mutex<Vfos>>> {
        match &self.on {
            On::Hamlib(v, _) => Some(Arc::clone(v)),
            On::Civ(..) => None,
        }
    }

    /// SPLIT on, as the words of a split off in a pass say. With the two VFOs changed over at the panel
    /// before it, the split goes out on the wrong one, and the next read of the dial finds it, as after a
    /// correction: for that one step, and no other, open off the dial judged is no fault here.
    ///
    /// Where another split stands in the uplink's place SPLIT shows as on: off first, then on.
    fn split_on_again(&mut self, way: &str, dice: &mut Dice) {
        if self.engine.lock().unwrap().split_tx_mhz().is_some() {
            self.order("split off", 20, dice);
        }
        if way != "A/B at the panel in a pass" {
            return self.order("SPLIT on", 0, dice);
        }
        let before = self.wrong.len();
        self.order("SPLIT on", 1, dice);
        let step = self.wrong.split_off(before);
        self.wrong
            .extend(step.into_iter().filter(|w| !w.starts_with("open on")));
        self.open_wrong = 0;
    }

    /// Run until transmit is open and stays so for two seconds.
    fn opens_within(&mut self, steps: usize) -> Option<usize> {
        let mut open = 0;
        for step in 0..steps + 10 {
            open = if self.may_key() { open + 1 } else { 0 };
            if open > 10 {
                return Some(step - 10);
            }
            self.go(1, |_| {});
        }
        None
    }
}

fn row(index: usize, way: &str, answers: (&str, Answers), waiting: (&str, &str)) -> Row {
    let mut dice = Dice::new(1, 0);
    let mut s = Session::new(RADIOS[index]);
    let play = |s: &mut Session, orders: &[(&str, usize)]| s.play(orders);
    match way {
        "A pressed after B" | "split on, on B" | "a pass picked on B" => play(&mut s, &[("B", 30)]),
        "split off, on B" => play(&mut s, &[("split", 8), ("B", 20)]),
        "the first split after a connect" => play(&mut s, &[("restart", 12)]),
        "A/B at the panel in a pass" => {
            play(&mut s, &[("pick", 12), ("correction", 5)]);
        }
        "a reconnect behind B" | "another radio and back, behind B" => play(&mut s, &[("B", 3)]),
        "B under a held key" => {
            s.ptt = true;
            s.go(4, |_| {});
        }
        "B under a tune" => s.go(4, |e| {
            e.set_tune(true);
        }),
        _ => {}
    }
    s.wrong.clear();
    if let Some(v) = s.vfos() {
        let mut v = v.lock().unwrap();
        match answers.1 {
            Answers::Ok => {}
            Answers::Always(verb, fault) => v.always = Some((verb, fault)),
            Answers::LinkLost => v.off = true,
        }
    }
    let shuts = match way {
        "A pressed after B" => "A",
        "split on, on B" | "the first split after a connect" => "split",
        "split off, on B" => "split off",
        "a pass picked on B" => "pick",
        "A/B at the panel in a pass" => "panel",
        "a reconnect behind B" => "reconnect",
        "another radio and back, behind B" => "",
        _ => "B",
    };
    if way == "another radio and back, behind B" {
        let first = s.engine.lock().unwrap().settings().active_radio;
        let other = s.engine.lock().unwrap().add_radio();
        s.engine.lock().unwrap().set_active_radio(other);
        s.engine.lock().unwrap().set_active_radio(first);
    }
    if !shuts.is_empty() {
        s.order(shuts, 0, &mut dice);
    }
    if !waiting.1.is_empty() {
        s.order(waiting.1, 0, &mut dice);
    }
    let mut shut = !s.may_key();
    for _ in 0..4 {
        s.go(1, |_| {});
        shut |= !s.may_key();
    }
    s.ptt = false;
    s.go(1, |e| {
        e.set_ptt(false);
        e.set_tune(false);
    });
    for _ in 0..4 {
        s.go(1, |_| {});
        shut |= !s.may_key();
    }
    if answers.1 == Answers::LinkLost {
        s.go(40, |_| {});
        if let Some(v) = s.vfos() {
            v.lock().unwrap().off = false;
        }
    }
    if way == "A/B at the panel in a pass" {
        // Open until the next read of the dial, which nothing in Nexus can shorten to none; and with the
        // link down nothing is read at all, so the next correction finds it.
        s.order("correction", 5, &mut dice);
        s.wrong.clear();
    }
    let mut bad = Vec::new();
    let mut how = Vec::new();
    match s.opens_within(SELF_STEPS) {
        Some(n) if !shut && n == 0 => how.push("never shut".to_string()),
        Some(n) => how.push(format!("opens by itself ({} ms on)", (n + 9) * 200)),
        None => {
            // The operator does what the words say.
            let mut opened = false;
            for turn in 0..4 {
                let words = s.words();
                let split_unknown = s.engine.lock().unwrap().split_unknown();
                if split_unknown && (words.is_empty() || turn > 0) {
                    // The older lock of a radio that confirms no split, on or off, with a line of its
                    // own in the CAT status: it opens once the radio answers a split off.
                    how.push("[split not confirmed: the older lock] the radio answers".into());
                    if let Some(v) = s.vfos() {
                        v.lock().unwrap().always = None;
                    }
                    s.order("split off", 0, &mut dice);
                    opened = s.opens_within(SELF_STEPS).is_some();
                    if opened {
                        break;
                    }
                    // With a bird held, split off is its downlink: the lock has its own words then.
                    assert!(s.words().contains("satellite's uplink"), "{}", s.words());
                    continue;
                }
                let act = if words.contains("Turn SPLIT on") {
                    "SPLIT on"
                } else if words.contains("SPLIT off") {
                    "split off"
                } else if words.contains("restart Nexus") {
                    "restart"
                } else if words.contains("did not take this satellite's uplink") {
                    assert!(words.contains("Let the satellite go"), "{words}");
                    "pass over"
                } else {
                    assert!(words.contains("Press A in Nexus"), "{words}");
                    "A"
                };
                if act == "restart" {
                    if let Some(v) = s.vfos() {
                        let mut v = v.lock().unwrap();
                        assert!(words.contains("VFO A on the radio itself"), "{words}");
                        (v.on_b, v.split) = (false, false);
                    }
                }
                how.push(format!("[{words}] {act}"));
                if act == "SPLIT on" {
                    s.split_on_again(way, &mut dice);
                } else {
                    s.order(act, 0, &mut dice);
                }
                if s.opens_within(SELF_STEPS).is_some() {
                    how.push("opens".into());
                    opened = true;
                    break;
                }
            }
            if !opened {
                how.push("NOTHING OPENS IT".into());
                bad.push("no way out".into());
            }
        }
    }
    s.order("ptt", 6, &mut dice);
    bad.extend(s.wrong.iter().cloned());
    Row {
        text: format!(
            "{} | {way} | {} | {} | {}",
            if s.radio.civ {
                "own CI-V".to_string()
            } else {
                s.radio.model.to_string()
            },
            answers.0,
            waiting.0,
            how.join(" -> ")
        ),
        bad,
    }
}

#[test]
fn every_lock_has_a_way_out() {
    let print = std::env::var("WAYS_TABLE").is_ok();
    let mut threads = Vec::new();
    for index in [0, 5, 6, 7, 8] {
        for way in WAYS {
            threads.push(std::thread::spawn(move || {
                let mut rows = Vec::new();
                for answers in ANSWERS {
                    if index == 8 && answers.1 != Answers::Ok {
                        continue;
                    }
                    for waiting in WAITING {
                        // The two VFOs changed over at the panel in the very moment Nexus is asked for
                        // a split, or for B on a radio that then takes no select: no dial read tells
                        // Nexus of it, as without this lock.
                        let hidden = waiting.1 == "split"
                            || (waiting.1 == "B"
                                && matches!(
                                    answers.1,
                                    Answers::Always('V', Fault::Refused | Fault::NoSuch)
                                ));
                        if way == "A/B at the panel in a pass" && hidden {
                            continue;
                        }
                        let name = format!("{index} | {way} | {} | {}", answers.0, waiting.0);
                        if !std::env::var("WAYS_ROW").is_ok_and(|w| !name.contains(&w)) {
                            rows.push(row(index, way, answers, waiting));
                        }
                    }
                }
                rows
            }));
        }
    }
    let rows: Vec<Row> = threads
        .into_iter()
        .flat_map(|t| t.join().unwrap())
        .collect();
    if print {
        for r in &rows {
            println!(
                "WAY {} {}",
                r.text,
                if r.bad.is_empty() {
                    String::new()
                } else {
                    format!("BAD {:?}", r.bad)
                }
            );
        }
    }
    let bad: Vec<String> = rows
        .iter()
        .filter(|r| !r.bad.is_empty())
        .map(|r| format!("{}: {:?}", r.text, r.bad))
        .collect();
    assert!(
        bad.is_empty(),
        "{} of {}:\n{}",
        bad.len(),
        rows.len(),
        bad.join("\n")
    );
}

/// The lines a Hamlib radio was sent, without what the poll reads.
fn sent_from(s: &Session, from: usize) -> Vec<String> {
    wire_of(s)[from..].to_vec()
}

/// ⛔ A SPLIT STANDS ON THE RADIO, B IS PRESSED AND NOT WRITTEN YET, AND THE NEXT SPLIT ASKED FOR, on a
/// radio that takes no VFO select. It is not waited for; but the split from before still stands, so
/// transmit is shut until the new one is written, and is judged on that.
#[test]
fn a_split_that_stands_keeps_it_shut_until_the_next_one_is_written() {
    for index in [0, 5, 6, 7] {
        for (what, fault) in [
            ("no such command", Fault::NoSuch),
            ("refused", Fault::Refused),
            ("no answer", Fault::LostNotTaken),
        ] {
            let mut s = Session::new(RADIOS[index]);
            s.vfos().unwrap().lock().unwrap().always = Some(('V', fault));
            s.play(&[("split", 30)]);
            assert!(s.may_key(), "scene, {what}: {:?}", s.radio);
            s.play(&[("B", 0), ("split 2", 40), ("ptt", 5)]);
            s.ends_on(144_350_000, what);
        }
    }
}

/// ...and that split goes wrong too: refused, or lost. The one from before stands on the radio, so
/// transmit is shut until the split is taken, which A in Nexus asks for again.
#[test]
fn a_split_that_stands_keeps_it_shut_where_the_next_one_goes_wrong_too() {
    for index in [0, 5, 6, 7] {
        for verb in ['S', 'I'] {
            for fault in [Fault::Refused, Fault::LostNotTaken] {
                for before in ["B", "reconnect"] {
                    let mut s = Session::new(RADIOS[index]);
                    let v = s.vfos().unwrap();
                    v.lock().unwrap().always = Some(('V', Fault::Refused));
                    s.play(&[("split", 30), (before, 0)]);
                    v.lock().unwrap().fault = Some((verb, fault));
                    s.play(&[("split 2", 60), ("A", 40), ("ptt", 5)]);
                    s.ends_on(144_350_000, &format!("{verb}, {fault:?}, {before}"));
                }
            }
        }
    }
}

/// A B select that was never answered, on a link that then says it has no such command: no B went out
/// either, and A opens at once. ⛔ Not where the radio took B.
#[test]
fn no_such_command_to_a_opens_only_behind_a_b_that_was_never_answered() {
    for index in [0, 5, 6, 7] {
        for taken in [false, true] {
            let mut s = Session::new(RADIOS[index]);
            let v = s.vfos().unwrap();
            if !taken {
                v.lock().unwrap().always = Some(('V', Fault::LostNotTaken));
            }
            s.play(&[("B", 5)]);
            v.lock().unwrap().always = Some(('V', Fault::NoSuch));
            s.play(&[("A", 5)]);
            assert_eq!(s.may_key(), !taken, "taken {taken}: {:?}", s.radio);
            s.play(&[("wait", 60)]);
            assert_eq!(s.may_key(), !taken, "taken {taken}, later: {:?}", s.radio);
            if !taken {
                s.play(&[("ptt", 5)]);
                s.ends_on(145_900_000, "A");
            }
        }
    }
}

/// ⛔ AN OPERATOR WHO NEVER PRESSED B IS NEVER TOLD THAT THEY DID: the first split or pass after a
/// connect with the A select refused or unanswered, a split with the link down, the split behind the
/// select unanswered, and A/B at the radio's panel in a pass.
#[test]
fn nobody_reads_that_they_pressed_b_who_did_not() {
    std::thread::scope(|scenes| {
        for index in [0, 5, 6, 7] {
            for (_, answers) in ANSWERS {
                scenes.spawn(move || no_b_in_the_words(index, answers));
            }
        }
    });
}

fn no_b_in_the_words(index: usize, answers: Answers) {
    for order in ["split", "pick", "panel"] {
        let mut s = Session::new(RADIOS[index]);
        s.play(&[("restart", 12)]);
        if order == "panel" {
            s.play(&[("pick", 12), ("correction", 5)]);
        }
        {
            let v = s.vfos().unwrap();
            let mut v = v.lock().unwrap();
            match answers {
                Answers::Ok => {}
                Answers::Always(verb, fault) => v.always = Some((verb, fault)),
                Answers::LinkLost => v.off = true,
            }
        }
        s.order(order, 0, &mut Dice::new(1, 0));
        let mut shut = 0;
        for _ in 0..60 {
            let radio = s.engine.lock().unwrap().snapshot().radio;
            let words = s.words();
            let what = format!("{order}, {answers:?}, {:?}: {words}", s.radio);
            assert!(!radio.tx_vfo_b_unconfirmed, "{what}");
            assert!(!words.contains("pressed B"), "{what}");
            let said = radio.tx_vfo_a_unconfirmed || radio.tx_split_unconfirmed;
            assert_eq!(said, !words.is_empty(), "the screen says it too: {what}");
            shut += usize::from(said);
            s.go(1, |_| {});
        }
        if answers == Answers::Always('V', Fault::Refused) && order != "panel" {
            assert!(shut > 5, "scene, {order}: {:?}", s.radio);
        }
    }
}

/// ⛔ NO VFO SELECT GOES OUT INTO A TUNE: a split, B or A asked for then waits for the carrier to end.
#[test]
fn no_vfo_select_goes_out_into_a_tune() {
    for index in [0, 5, 7] {
        for what in ["split", "B", "A"] {
            let mut s = Session::new(RADIOS[index]);
            if what != "B" {
                s.play(&[("B", 30)]);
            }
            s.go(5, |e| {
                e.set_tune(true);
            });
            let v = s.vfos().unwrap();
            assert!(v.lock().unwrap().keyed, "scene: {:?}", s.radio);
            let from = wire_of(&s).len();
            s.play(&[(what, 12)]);
            assert!(v.lock().unwrap().keyed, "scene: {:?}", s.radio);
            let wire = sent_from(&s, from);
            let into: Vec<_> = wire
                .iter()
                .filter(|l| l.starts_with(['V', 'S', 'I']))
                .collect();
            assert!(into.is_empty(), "{what}, {:?}: {into:?}", s.radio);
            s.go(20, |e| {
                e.set_tune(false);
            });
            let wire = sent_from(&s, from);
            let select = if what == "B" { "V VFOB" } else { "V VFOA" };
            assert!(
                wire.iter().any(|l| l == select),
                "{what}, behind it: {wire:?}"
            );
            assert_eq!(v.lock().unwrap().selected_keyed, 0);
            assert!(s.may_key(), "{what}: {:?}", s.radio);
        }
    }
}

/// ⛔ NOTHING OF A SPLIT GOES TO A RADIO THAT TOOK B AND REFUSES A: it would transmit on VFO A's dial.
#[test]
fn no_split_goes_out_behind_an_a_select_that_was_refused() {
    for index in CONFIRMS_B {
        for order in ["split", "pick"] {
            for fault in [Fault::Refused, Fault::NoSuch, Fault::LostNotTaken] {
                let mut s = Session::new(RADIOS[index]);
                s.play(&[("B", 30)]);
                assert!(s.may_key(), "scene, B confirmed: {:?}", s.radio);
                s.vfos().unwrap().lock().unwrap().always = Some(('V', fault));
                let from = wire_of(&s).len();
                s.play(&[(order, 60)]);
                let wire = sent_from(&s, from);
                assert!(wire.iter().any(|l| l == "V VFOA"), "scene: {wire:?}");
                assert!(
                    !wire.iter().any(|l| l.starts_with(['S', 'I', 'X'])),
                    "{order}, {fault:?}, {:?}: {wire:?}",
                    s.radio
                );
                assert!(!s.may_key(), "{order}, {fault:?}, {:?}", s.radio);
            }
        }
    }
}

/// ⛔ WHERE HAMLIB KEYS BY A LINE OF THE CAT PORT ITS PTT READ IS THAT LINE, and says "off" of an over at
/// the radio's own microphone. In a pass the uplink on the dial is then no sign of A/B at the panel, and
/// no VFO select goes into the over. (Where Hamlib asks the radio, it still is one.)
#[test]
fn a_microphone_over_that_ptt_cannot_see_is_no_press_of_a_b() {
    for index in [0, 5, 6, 7] {
        for line in ["rts", "dtr"] {
            let mut s = Session::new(RADIOS[index]);
            {
                let mut e = s.engine.lock().unwrap();
                let mut set = e.settings().clone();
                (set.ptt_method, set.serial_port) = (line.into(), "/dev/ttyUSB9".into());
                e.apply_settings(set);
            }
            s.play(&[("wait", 10), ("pick", 12), ("correction", 5), ("wait", 5)]);
            assert!(keys_on_the_cat_port(&s.state.applied), "scene");
            std::thread::sleep(UNKEY_SHOWS_WITHIN);
            let from = wire_of(&s).len();
            let v = s.vfos().unwrap();
            (v.lock().unwrap().mic, v.lock().unwrap().ptt_is_a_line) = (true, true);
            s.play(&[("wait", 15), ("correction", 5), ("wait", 10)]);
            let wire = sent_from(&s, from);
            assert!(
                !wire.iter().any(|l| l.starts_with("V ")),
                "{line}, {:?}: {wire:?}",
                s.radio
            );
        }
    }
}
