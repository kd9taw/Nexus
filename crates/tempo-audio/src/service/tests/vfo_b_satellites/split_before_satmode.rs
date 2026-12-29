//! ⛔ THE SPLIT OF A BIRD ON ONE BAND IS OFF BEFORE SATELLITE MODE COMES ON FOR A BIRD ON TWO, on Nexus's
//! own CI-V. Icom does not say whether an A/B split outlives satellite mode (IC-9700 CI-V Reference
//! Guide A7508-3EX-4, `0F` and `16 5A`), so the stand-in radio is the worse of the two: its split is
//! back when satellite mode ends, with the first bird's uplink in it.

use super::named_bird::{pick, CROSS_BAND, DOPPLER_HZ, SAME_BAND};
use super::*;
use crate::civ::engine::tests_support::SplitFault;

/// What the operator does between two keys.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Act {
    Same,
    Cross,
    LetGo,
    Tune,
    /// Another radio, and back on this one.
    OtherRadio,
    /// The connection opened again, on the radio as it stands.
    Reconnect,
}
const ACTS: [Act; 6] = [
    Act::Same,
    Act::Cross,
    Act::LetGo,
    Act::Tune,
    Act::OtherRadio,
    Act::Reconnect,
];

impl Pass {
    fn regs(&self) -> Arc<Mutex<Regs>> {
        match &self.on {
            On::Civ(regs) => Arc::clone(regs),
            On::Hamlib(..) => panic!("scene"),
        }
    }

    fn act(&mut self, act: Act, steps: usize) {
        let now = self.clock_ms;
        match act {
            Act::Same => self.go(steps, |e| {
                pick(e, "SAME", 0, SAME_BAND, now);
                e.set_sat_pass_engaged(true);
            }),
            Act::Cross => self.go(steps, |e| {
                pick(e, "CROSS", 0, CROSS_BAND, now);
                e.set_sat_pass_engaged(true);
            }),
            Act::LetGo => self.go(steps, |e| e.set_sat_transponder(None)),
            Act::Tune => self.go(steps, |e| {
                e.set_sat_transponder(None);
                e.set_frequency(145.5, "2m", "USB");
            }),
            Act::OtherRadio => {
                let (here, other) = {
                    let mut e = self.engine.lock().unwrap();
                    let (here, radios) = (e.settings().active_radio, e.settings().radios.clone());
                    let other = radios.iter().map(|r| r.id).find(|id| *id != here);
                    (here, other.unwrap_or_else(|| e.add_radio()))
                };
                self.go(steps, |e| e.set_active_radio(other));
                self.go(steps, |e| e.set_active_radio(here));
            }
            Act::Reconnect => self.go(steps, |e| {
                let mut s = e.settings().clone();
                s.baud = if s.baud == 9600 { 19200 } else { 9600 };
                e.apply_settings(s);
            }),
        }
    }

    /// The next key, and where it had to go: the uplink of the bird named, else the split or the dial
    /// on screen.
    fn key_is_wrong(&mut self) -> Option<String> {
        let on = self.next_key();
        let (dial, split) = {
            let e = self.engine.lock().unwrap();
            (e.settings().dial_hz(), e.snapshot().radio.split_tx_mhz)
        };
        let shown = split.map_or(dial, |mhz| (mhz * 1e6).round() as u64);
        let want = match self.named().as_deref() {
            Some("SAME|transponder") => SAME_BAND.uplink_centre_hz,
            Some("CROSS|transponder") => CROSS_BAND.uplink_centre_hz,
            _ => shown,
        };
        let right = on.is_some_and(|hz| hz.abs_diff(want) <= DOPPLER_HZ);
        (!right).then(|| format!("keyed on {on:?}, not {want}"))
    }
}

/// Keyed as it stands, and behind a Doppler step: a step asks for the uplink again, so it hides one
/// that nothing had asked for.
fn played(order: &[Act; 3]) -> Option<String> {
    [0, 1].into_iter().find_map(|steps| {
        let mut p = Pass::new(CIV_CROSS);
        for act in *order {
            p.act(act, 6);
        }
        p.doppler(steps);
        let why = p.key_is_wrong()?;
        Some(format!("{order:?}, {steps} Doppler steps: {why}"))
    })
}

/// Every order of three with a bird on two bands in it, of: a bird on one band, one on two, letting
/// go, a tune, another radio and back, and a reconnect.
#[test]
fn in_every_order_the_next_key_is_on_the_bird_or_the_dial_on_screen() {
    let orders: Vec<[Act; 3]> = (0..216)
        .map(|n| [ACTS[n / 36], ACTS[n / 6 % 6], ACTS[n % 6]])
        .filter(|order| order.contains(&Act::Cross))
        .collect();
    let mut wrong = Vec::new();
    std::thread::scope(|threads| {
        let runs: Vec<_> = orders
            .chunks(orders.len().div_ceil(4))
            .map(|orders| threads.spawn(|| orders.iter().filter_map(played).collect::<Vec<_>>()))
            .collect();
        for run in runs {
            wrong.extend(run.join().expect("played"));
        }
    });
    assert!(wrong.is_empty(), "{} wrong: {wrong:#?}", wrong.len());
}

/// ⛔ The split off refused, or not confirmed: satellite mode is not sent, no key goes out, and
/// the lock and the CAT status say so, while the new bird is heard and followed. Picked again it opens
/// once the radio takes it, and so do letting the bird go and a tune.
#[test]
fn a_split_that_does_not_go_off_shuts_transmit_and_says_so() {
    for fault in [
        SplitFault::RefusesOff,
        SplitFault::StaysOn,
        SplitFault::ReadLost,
    ] {
        for way_out in [Act::Cross, Act::LetGo, Act::Tune] {
            let what = format!("{fault:?} {way_out:?}");
            let mut p = Pass::new(CIV_CROSS);
            p.act(Act::Same, 12);
            p.doppler(1);
            assert_eq!(p.key_is_wrong(), None, "{what}: scene");
            p.regs().lock().unwrap().split_fault = fault;
            p.act(Act::Cross, 12);
            p.shut_for_the_uplink(&what, "The radio did not take the satellite uplink");
            assert!(!p.regs().lock().unwrap().satmode, "{what}");
            p.regs().lock().unwrap().split_fault = SplitFault::None;
            p.act(way_out, 12);
            assert_eq!(p.key_is_wrong(), None, "{what}");
            p.act(Act::Tune, 12);
            assert_eq!(p.key_is_wrong(), None, "{what}, tuned");
        }
    }
}

/// The radio was left in a split by an earlier run of Nexus, and the first thing done is a pick.
#[test]
fn a_split_left_on_the_radio_is_off_before_the_first_pick() {
    let mut p = Pass::new(CIV_CROSS);
    p.regs().lock().unwrap().split = true;
    p.act(Act::Cross, 12);
    assert_eq!(p.key_is_wrong(), None);
    p.act(Act::Tune, 12);
    assert_eq!(p.key_is_wrong(), None);
}
