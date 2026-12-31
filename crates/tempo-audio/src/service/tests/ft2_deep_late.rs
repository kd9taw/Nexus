//! FT2 on a computer Deep runs late on, on the real loop: a pass that starts at 2.6 s, is still
//! running at its period's end and finds a station is a late one, and the fourth in eight brings the
//! FT screen's note (`DecodeLoad::deep_late`). When the loop keys, and what, is the same with the note as without.

use super::ft_midover::HeldWorker;
use super::*;

const PERIOD_MS: f64 = 3_750.0;

struct Ft2 {
    engine: Arc<Mutex<Engine>>,
    state: RadioLoop,
    backend: MockBackend,
    rig: Rig,
    station: StationSinks,
    worker: HeldWorker,
}

impl Ft2 {
    fn new() -> Ft2 {
        let mut state = loop_state();
        let worker = HeldWorker::install(&mut state);
        let mut s = Ft2 {
            engine: wsjt_engine(Tier::Ft2),
            state,
            backend: MockBackend::new(),
            rig: Rig::vox(),
            station: StationSinks::new(),
            worker,
        };
        {
            let mut e = s.engine.lock().unwrap();
            e.set_license_class("extra");
            e.set_frequency(14.084, "20m", "USB");
        }
        s.tick(100.0);
        s
    }

    fn tick(&mut self, now: f64) {
        tick(
            &mut self.state,
            &self.engine,
            &mut self.backend,
            &mut self.rig,
            &mut self.station,
            now,
        );
    }

    /// The period `slot`, with a station in it: its pass starts at 2.6 s and lands 50 ms before the
    /// period's end, or, `late`, 50 ms after it.
    fn period(&mut self, slot: u64, late: bool) {
        self.period_over(slot, late, true);
    }

    /// [`Ft2::period`], silent when not `heard`.
    fn period_over(&mut self, slot: u64, late: bool, heard: bool) {
        use tempo_core::modes::{make_mode, ModeKind};
        let mode = make_mode(ModeKind::Ft2);
        let wave = mode.gen_wave(&mode.encode("CQ K1ABC FN42"), 12_000.0, 1_200.0);
        let level = if heard { 0.1 } else { 0.0 };
        let mut audio: Vec<f32> = wave.iter().map(|w| level * w).collect();
        audio.resize(45_000, 0.0);
        let start = slot as f64 * PERIOD_MS;
        self.tick(start + 100.0);
        // The boundary's own pass over the period before, when that one was in time.
        if let Some(r) = self.worker.try_decode() {
            self.worker.land(r);
        }
        self.tick(start + 200.0);
        self.backend.queue_capture(audio[..31_200].to_vec());
        self.tick(start + 2_580.0);
        assert!(!self.state.decode_in_flight, "nothing before 2.6 s");
        self.tick(start + 2_600.0);
        assert!(self.state.decode_in_flight, "the pass starts at 2.6 s");
        let result = self.worker.decode();
        assert_eq!(result.pass(), DecodePass::Early);
        assert_eq!(!result.decodes().is_empty(), heard, "period {slot}");
        self.backend.queue_capture(audio[31_200..44_400].to_vec());
        self.tick(start + 3_700.0);
        if late {
            self.tick(start + PERIOD_MS);
            self.worker.land(result);
            self.tick(start + PERIOD_MS + 50.0);
        } else {
            self.worker.land(result);
            self.tick(start + 3_710.0);
        }
    }

    fn said(&self) -> bool {
        let load = self.engine.lock().unwrap().snapshot().decode_load;
        load.expect("a pass was measured").deep_late
    }
}

#[test]
fn a_pass_still_running_at_the_periods_end_is_late_and_one_just_before_it_is_not() {
    let mut s = Ft2::new();
    for slot in 1..=12 {
        s.period(slot, false);
        assert!(!s.said(), "in time, period {slot}");
    }
    for slot in 13..=16 {
        s.period(slot, true);
        assert_eq!(s.said(), slot == 16, "late, period {slot}");
    }
    for slot in 17..=24 {
        s.period(slot, false);
        assert_eq!(s.said(), slot < 24, "in time again, period {slot}");
    }
}

#[test]
fn a_late_pass_over_an_empty_band_brings_no_note() {
    let mut s = Ft2::new();
    for slot in 1..=20 {
        s.period_over(slot, true, false);
        assert!(!s.said(), "nobody there, period {slot}");
    }
    for slot in 21..=24 {
        s.period(slot, true);
        assert_eq!(s.said(), slot == 24, "a station, period {slot}");
    }
}

/// Queue a CQ, hear one more period, and tick through the boundary after it: the tick that keyed,
/// ms into the period, and the audio it handed the card.
fn cq_over(s: &mut Ft2, rx_slot: u64) -> (f64, Vec<f32>) {
    {
        let mut e = s.engine.lock().unwrap();
        e.broadcast("CQ W9XYZ EN37");
        e.set_tx_even(true);
        let _ = e.take_immediate_tx();
    }
    s.period(rx_slot, false);
    let boundary = (rx_slot + 1) as f64 * PERIOD_MS;
    let mut phase = -30.0;
    while phase < 1_000.0 {
        s.tick(boundary + phase);
        if s.rig.keyed {
            return (phase, s.backend.played.clone());
        }
        phase += 10.0;
    }
    panic!("the CQ never keyed");
}

#[test]
fn an_over_keys_at_the_same_moment_with_the_same_audio_with_the_note_as_without() {
    let (mut quick, mut late) = (Ft2::new(), Ft2::new());
    for slot in 1..=4 {
        quick.period(slot, false);
        late.period(slot, true);
    }
    assert_eq!((quick.said(), late.said()), (false, true));
    let (at_quick, at_late) = (cq_over(&mut quick, 5), cq_over(&mut late, 5));
    assert_eq!((quick.said(), late.said()), (false, true));
    assert_eq!(at_quick.0, 0.0, "keyed at the boundary");
    assert!(at_quick == at_late && !at_quick.1.is_empty());
}
