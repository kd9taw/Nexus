//! Each FT8 decoder starts its full pass when its own program does.
//!
//! The JTDX-style decoder starts at 48 half-symbols, 13.824 s into the period, as JTDX does with
//! its early start, which is on by default (JTDX `mainwindow.cpp:1622-1624`, `:1450-1451`).
//! WSJT-X's standard decoder starts at 50, 14.40 s (`widgets/mainwindow.cpp:2222` v3.0.2), and so
//! does a SuperFox Hound's period, which the standard decoder always decodes (`:2212`). FT8's early
//! pass and FT4 keep their moments whichever decoder is chosen.
//!
//! The loop is the real `RadioLoop::step`; the decodes are the real decoders', on real FT8 audio.

use super::ft_midover::HeldWorker;
use super::*;
use tempo_app::settings::{DecoderStyle, JtdxCustom, JtdxPreset, Settings, SpecialOp};
use tempo_core::modes::ModeKind;

const RR73: &str = "W9XYZ K1ABC RR73";

/// One pass the loop dispatched: which, when (ms into the period), and what it found.
type Ran = (DecodePass, f64, Vec<String>);

/// W9XYZ, waiting for K1ABC's RR73, with `set` applied to its settings.
struct Scene {
    engine: Arc<Mutex<Engine>>,
    backend: MockBackend,
    rig: Rig,
    state: RadioLoop,
    station: StationSinks,
    worker: HeldWorker,
}

impl Scene {
    fn new(tier: Tier, set: impl FnOnce(&mut Settings)) -> Scene {
        let engine = wsjt_engine(tier);
        let mut state = loop_state();
        let worker = HeldWorker::install(&mut state);
        let mut s = Scene {
            engine,
            backend: MockBackend::new(),
            rig: Rig::vox(),
            state,
            station: StationSinks::new(),
            worker,
        };
        s.tick(100.0); // slot 0: nothing queued yet
        let kind = if tier == Tier::Ft8 {
            ModeKind::Ft8
        } else {
            ModeKind::Ft4
        };
        awaiting_rr73(&s.engine, kind);
        {
            let mut e = s.engine.lock().unwrap();
            let mut st = e.settings().clone();
            set(&mut st);
            e.apply_settings(st);
        }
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

    /// Slot 1 in 2 ms ticks, `audio` arriving as it is played, to `until` ms into it. A pass's
    /// result reaches the loop at the first tick at least `busy(pass)` ms after its dispatch.
    fn period(&mut self, audio: &[f32], until: f64, busy: impl Fn(DecodePass) -> f64) -> Vec<Ran> {
        let period = self.engine.lock().unwrap().active_slot_secs() * 1000.0;
        let (mut ran, mut fed, mut held) = (Vec::<Ran>::new(), 0, None);
        for i in 0..=(until / 2.0) as usize {
            let ms = i as f64 * 2.0;
            let n = ((ms * 12.0) as usize).min(audio.len());
            self.backend.queue_capture(audio[fed..n].to_vec());
            fed = n;
            if held.as_ref().is_some_and(|(at, _)| ms >= *at) {
                self.worker.land(held.take().unwrap().1);
            }
            self.tick(period + ms);
            if let Some(result) = self.worker.try_decode() {
                let pass = result.pass();
                ran.push((pass, ms, self.worker.found_messages()));
                held = Some((ms + busy(pass), result));
            }
        }
        if let Some((_, result)) = held {
            self.worker.land(result);
        }
        ran
    }
}

fn moments(ran: &[Ran]) -> Vec<(DecodePass, f64)> {
    ran.iter().map(|r| (r.0, r.1)).collect()
}

fn jtdx(preset: JtdxPreset) -> impl Fn(&mut Settings) {
    move |st| {
        st.ft8_decoder = DecoderStyle::Jtdx;
        st.jtdx_preset = preset;
    }
}

/// A period with no signal in it: only the moments are of interest.
fn quiet() -> Vec<f32> {
    wsjt_slot_audio(ModeKind::Ft8, "", 180_000)
}

/// ⭐ The JTDX-style decoder's full pass starts at 48 half-symbols, 13.824 s, on every preset that
/// searches as WSJT-X's does, and as a Hound. The early pass keeps its moment, and WSJT-X's 47 step
/// (13.536 s), whose work this decoder never uses, does not stand in the way.
#[test]
fn the_jtdx_style_full_pass_starts_at_13_824_s() {
    use DecodePass::{Boundary, Early};
    for preset in [JtdxPreset::Easy, JtdxPreset::Keen, JtdxPreset::Custom] {
        let ran = Scene::new(Tier::Ft8, jtdx(preset)).period(&quiet(), 14_990.0, |_| 20.0);
        assert_eq!(
            moments(&ran),
            [(Early, 11_808.0), (Boundary, 13_824.0)],
            "{preset:?}"
        );
    }
    let ran = Scene::new(Tier::Ft8, |st| {
        jtdx(JtdxPreset::Keen)(st);
        st.special_op = SpecialOp::Hound;
    })
    .period(&quiet(), 14_990.0, |_| 20.0);
    assert_eq!(
        moments(&ran),
        [(Early, 11_808.0), (Boundary, 13_824.0)],
        "Hound"
    );
}

/// What does not move: the standard decoder's three moments, a SuperFox Hound's (the standard
/// decoder's, whatever is chosen), and FT4's one pass on either decoder.
#[test]
fn every_other_full_pass_keeps_its_moment() {
    use DecodePass::{Boundary, Early, Residual};
    let stock = [
        (Early, 11_808.0),
        (Residual, 13_536.0),
        (Boundary, 14_400.0),
    ];
    let ran = Scene::new(Tier::Ft8, |_| {}).period(&quiet(), 14_990.0, |_| 20.0);
    assert_eq!(moments(&ran), stock, "the standard decoder");
    let ran = Scene::new(Tier::Ft8, |st| {
        jtdx(JtdxPreset::Keen)(st);
        st.special_op = SpecialOp::SuperHound;
    })
    .period(&quiet(), 14_990.0, |_| 20.0);
    assert_eq!(moments(&ran), stock, "a SuperFox Hound");
    for style in [DecoderStyle::Standard, DecoderStyle::Jtdx] {
        let ran = Scene::new(Tier::Ft4, |st| st.ft4_decoder = style).period(
            &quiet()[..90_000],
            7_490.0,
            |_| 20.0,
        );
        assert_eq!(moments(&ran), [(Boundary, 6_048.0)], "FT4 {style:?}");
    }
}

/// Ludicrous keeps 14.40 s, by choice: it searches as SWL, for stations with very late clocks (JTDX
/// waits until 14.688 s there). So does Custom with SWL mode on.
#[test]
fn ludicrous_and_swl_mode_start_at_14_40_s() {
    use DecodePass::{Boundary, Early, Residual};
    let kept = [
        (Early, 11_808.0),
        (Residual, 13_536.0),
        (Boundary, 14_400.0),
    ];
    let ran =
        Scene::new(Tier::Ft8, jtdx(JtdxPreset::Ludicrous)).period(&quiet(), 14_990.0, |_| 20.0);
    assert_eq!(moments(&ran), kept, "Ludicrous");
    let swl = |st: &mut Settings| {
        jtdx(JtdxPreset::Custom)(st);
        st.jtdx_custom = JtdxCustom {
            swl: true,
            ..st.jtdx_custom
        };
    };
    let ran = Scene::new(Tier::Ft8, swl).period(&quiet(), 14_990.0, |_| 20.0);
    assert_eq!(moments(&ran), kept, "Custom with SWL mode on");
}

/// A decoder still busy at 13.824 s: the full pass starts when it is free, once, and no period is
/// dropped.
#[test]
fn a_decoder_busy_at_13_824_s_starts_its_full_pass_when_it_is_free() {
    use DecodePass::{Boundary, Early};
    let mut s = Scene::new(Tier::Ft8, jtdx(JtdxPreset::Keen));
    let ran = s.period(&quiet(), 14_990.0, |pass| {
        if pass == Early {
            2_200.0 // to 14.008 s
        } else {
            20.0
        }
    });
    assert_eq!(moments(&ran), [(Early, 11_808.0), (Boundary, 14_008.0)]);
    assert_eq!(s.state.dropped_decodes, 0);
}

/// The reply of a station on an ordinary clock, found by the 13.824 s pass, is in the boundary's
/// decision, and what the early pass handed on is not handed on again.
#[test]
fn a_reply_the_13_824_s_pass_finds_is_in_the_boundary_decision() {
    let audio = wsjt_slot_audio(ModeKind::Ft8, RR73, 180_000);
    let mut s = Scene::new(Tier::Ft8, jtdx(JtdxPreset::Keen));
    // The early pass's moment passed with nothing found: only the full pass hears K1ABC.
    s.tick(15_000.0);
    s.state.early_done_slot = Some(1);
    let ran = s.period(&audio, 14_990.0, |_| 600.0);
    assert_eq!(
        ran,
        [(DecodePass::Boundary, 13_824.0, vec![RR73.to_string()])]
    );
    s.tick(30_000.0);
    assert!(s.rig.keyed, "keyed at the boundary");
    assert_eq!(
        wsjt_messages_played(ModeKind::Ft8, &s.backend.played),
        ["K1ABC W9XYZ 73"],
        "the 73, not the R-report again"
    );

    // With the early pass run, the reply is its to hand on.
    let mut s = Scene::new(Tier::Ft8, jtdx(JtdxPreset::Keen));
    let ran = s.period(&audio, 14_990.0, |_| 600.0);
    assert_eq!(
        ran,
        [
            (DecodePass::Early, 11_808.0, vec![RR73.to_string()]),
            (DecodePass::Boundary, 13_824.0, vec![]),
        ]
    );
}
