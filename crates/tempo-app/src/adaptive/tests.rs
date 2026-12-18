//! The controller against a simulated machine: no decoder, no clock, no sleeps. The plant's time
//! model is the bench's (Keen about 2.4 s on one thread, about 0.8 s on eight, a fifth serial),
//! with a fixed-seed jitter.

use super::*;

/// A deterministic jitter source (a 64-bit LCG): no new dependency, the same sequence every run.
struct Lcg(u64);
impl Lcg {
    fn next(&mut self) -> f64 {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        ((self.0 >> 11) as f64) / ((1u64 << 53) as f64)
    }
}

/// How much work each rung does, against Keen's.
fn work(r: Rung) -> f64 {
    match r {
        Rung::Light => 0.25,
        Rung::Easy => 0.5,
        Rung::Deeper => 0.75,
        Rung::Keen => 1.0,
        Rung::Ludicrous => 1.35,
    }
}

const BUDGET: f64 = 2_100.0;

/// A simulated computer and band, pass by pass.
struct Sim {
    cores: u32,
    cores_free: CoresFree,
    /// Keen on one thread, ms, on a normal band.
    keen_1t: f64,
    /// Cores busy with other programs at pass `p`.
    other: Box<dyn Fn(u64) -> f64>,
    /// How full the band is at pass `p` (1 = normal).
    band: Box<dyn Fn(u64) -> f64>,
    /// This window's share at pass `p` (`None` alone).
    share: Box<dyn Fn(u64) -> Option<u32>>,
    /// Whether the screen probes can see (`false`: the window is hidden).
    screen_known: bool,
    /// The operator handled a window before pass `p`.
    handled: Box<dyn Fn(u64) -> bool>,
    /// The deepest rung allowed at pass `p`.
    max_rung: Box<dyn Fn(u64) -> Rung>,
    /// A screen class forced at pass `p` (a GC pause, a drag, a screen that always stutters).
    forced: Box<dyn Fn(u64) -> Option<Screen>>,
    rng: Lcg,
}

impl Sim {
    fn new(cores: u32, keen_1t: f64) -> Self {
        Sim {
            cores,
            cores_free: CoresFree::Automatic,
            keen_1t,
            other: Box::new(|_| 0.0),
            band: Box::new(|_| 1.0),
            share: Box::new(|_| None),
            screen_known: true,
            handled: Box::new(|_| false),
            max_rung: Box::new(|_| Rung::Ludicrous),
            forced: Box::new(|_| None),
            rng: Lcg(0x5eed),
        }
    }

    fn limits(&self, p: u64) -> Limits {
        Limits {
            cores: self.cores,
            cores_free: self.cores_free,
            share: (self.share)(p),
            max_rung: (self.max_rung)(p),
            chosen_ceiling: false,
        }
    }

    /// One pass on `plan` at pass `p`: what the decoder and the probes would report.
    fn pass(&mut self, plan: PassPlan, p: u64) -> Observation {
        let free = (f64::from(self.cores) - (self.other)(p)).max(0.0);
        let n = plan.threads;
        let eff = (f64::from(n)).min(free.floor().max(1.0)) as u32;
        let mut took = rescale(
            self.keen_1t * work(plan.rung) * (self.band)(p),
            1,
            eff.max(1),
        );
        // A barrier-synchronised decode with more threads than free cores waits on the starved one.
        let over = f64::from(n) - free;
        if over > 0.0 {
            took *= 1.0 + 0.5 * over;
        }
        took *= 0.97 + 0.06 * self.rng.next();
        let margin = free - f64::from(n);
        let screen = if let Some(f) = (self.forced)(p) {
            f
        } else if !self.screen_known {
            Screen::Unknown
        } else if margin < 0.5 {
            Screen::Stuttering
        } else if margin < 1.5 {
            Screen::Strained
        } else {
            Screen::Clear
        };
        Observation {
            rung: Some(plan.rung),
            threads: n,
            took_ms: took,
            budget_ms: BUDGET,
            stopped: took > BUDGET,
            screen,
            free_before: Some(free),
            free_tail_min: Some(margin),
            efficiency: Some(if over > 0.0 { 0.4 } else { 0.9 }),
            ..Observation::default()
        }
    }
}

/// One pass of the loop.
#[derive(Debug, Clone, Copy)]
struct Trace {
    plan: PassPlan,
    obs: Observation,
    reason: Option<Reason>,
    after: (Rung, u32),
}

fn run(sim: &mut Sim, passes: u64) -> (AdaptiveState, Vec<Trace>) {
    let mut st = AdaptiveState::default();
    let mut trace = Vec::new();
    for p in 0..passes {
        let limits = sim.limits(p);
        let pre = PrePass {
            free_before: Some(f64::from(sim.cores) - (sim.other)(p)),
            window_handled: (sim.handled)(p),
            deferred: false,
        };
        let plan = plan(&st, &limits, &pre);
        let obs = sim.pass(plan, p);
        let reason = step(&mut st, &obs, &limits);
        trace.push(Trace {
            plan,
            obs,
            reason,
            after: (st.rung, st.threads),
        });
    }
    (st, trace)
}

fn changes(trace: &[Trace]) -> usize {
    trace.iter().filter(|t| t.reason.is_some()).count()
}

fn first_at(trace: &[Trace], rung: Rung) -> Option<usize> {
    trace.iter().position(|t| t.after.0 == rung)
}

// ---- the ladder and the budgets ------------------------------------------------------------

#[test]
fn the_rungs_are_the_presets_knobs_exactly() {
    let p = |x: JtdxPreset| x.knobs(&JtdxCustom::default());
    assert_eq!(
        Rung::Easy.knobs(1),
        JtdxCustom {
            threads: 1,
            ..p(JtdxPreset::Easy)
        }
    );
    assert_eq!(
        Rung::Keen.knobs(6),
        JtdxCustom {
            threads: 6,
            ..p(JtdxPreset::Keen)
        }
    );
    assert_eq!(
        Rung::Ludicrous.knobs(12),
        p(JtdxPreset::Ludicrous),
        "the top rung is the Ludicrous preset, SWL and all"
    );
    let d = Rung::Deeper.knobs(2);
    assert_eq!((d.cycles, d.sensitivity, d.swl), (3, 2, false));
    let l = Rung::Light.knobs(1);
    assert_eq!((l.cycles, l.sensitivity, l.swl), (1, 1, false));
    for r in Rung::ALL {
        let k = r.knobs(4);
        assert_eq!(
            (k.rx_freq_sensitivity, k.wide_dx_search, k.cand_thin),
            (3, true, 100)
        );
        assert_eq!(k.swl, r == Rung::Ludicrous, "{r:?}: SWL only at the top");
    }
}

#[test]
fn the_cost_table_is_pinned() {
    let t: Vec<f64> = Rung::ALL.iter().map(|r| r.cost_up()).collect();
    assert_eq!(t, vec![1.6, 1.5, 1.3, 1.35, 1.0]);
}

#[test]
fn the_budgets_follow_the_cores_and_the_operators_choice() {
    let b = |c, f| budgets(c, f, 0);
    // Automatic: room 3 on 4, 7 on 8, 10 on 12, 12 on 16+; base is the automatic count
    // (`auto_threads`), which leaves the window a core on 4 threads.
    assert_eq!(
        (
            b(4, CoresFree::Automatic).room,
            b(4, CoresFree::Automatic).base
        ),
        (3, 2)
    );
    assert_eq!(
        (
            b(8, CoresFree::Automatic).room,
            b(8, CoresFree::Automatic).base
        ),
        (7, 6)
    );
    assert_eq!(
        (
            b(12, CoresFree::Automatic).room,
            b(12, CoresFree::Automatic).base
        ),
        (10, 9)
    );
    assert_eq!(
        (
            b(32, CoresFree::Automatic).room,
            b(32, CoresFree::Automatic).base
        ),
        (12, 12)
    );
    // The operator's choice is a floor on what is kept free.
    assert_eq!(b(8, CoresFree::Four).ceiling, 4);
    assert_eq!(b(16, CoresFree::Half).ceiling, 8);
    assert_eq!(b(4, CoresFree::Four).ceiling, 1, "never under one thread");
    assert_eq!(b(1, CoresFree::Automatic).ceiling, 1);
    assert_eq!(
        b(0, CoresFree::Automatic).ceiling,
        1,
        "core count unknown: 1"
    );
    // The learned reserve adds to it.
    assert_eq!(budgets(8, CoresFree::Automatic, 2).ceiling, 5);
    // Never the last core.
    for c in 2..64 {
        assert!(b(c, CoresFree::Automatic).ceiling < c);
    }
}

#[test]
fn automatic_leaves_the_window_a_core_on_four_threads_or_fewer() {
    // At most two fewer than the threads on 4 or fewer (never none); WSJT-X's table above.
    assert_eq!(
        [1, 2, 3, 4].map(auto_threads),
        [1, 1, 1, 2],
        "a 2-core/4-thread machine decodes on 2, leaving the window a core"
    );
    for c in 5..=8 {
        assert_eq!(auto_threads(c), c - 2, "{c}: WSJT-X's table");
    }
    for c in 9..=15 {
        assert_eq!(auto_threads(c), c - 3, "{c}: WSJT-X's table");
    }
    for c in 16..=64 {
        assert_eq!(auto_threads(c), 12, "{c}: WSJT-X's table");
    }
}

#[test]
fn automatic_threads_match_the_table_the_settings_form_reads() {
    // Settings' Keen warning counts cores by its own copy of this table (`autoThreads`); both
    // tests read this file, so the two cannot drift apart.
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Table {
        cores_to_threads: Vec<(u32, u32)>,
    }
    let table: Table =
        serde_json::from_str(include_str!("../../tests/fixtures/auto_threads.json")).unwrap();
    assert!(!table.cores_to_threads.is_empty());
    for (cores, threads) in table.cores_to_threads {
        assert_eq!(auto_threads(cores), threads, "{cores} cores");
    }
}

#[test]
fn the_free_cap_leaves_a_core_and_never_reaches_zero() {
    assert_eq!(free_cap(Some(6.0)), Some(5));
    assert_eq!(free_cap(Some(6.9)), Some(5));
    assert_eq!(free_cap(Some(0.3)), Some(1));
    assert_eq!(free_cap(Some(f64::NAN)), None);
    assert_eq!(free_cap(None), None);
}

#[test]
fn zones_have_their_edges() {
    assert_eq!(zone(0.45), Zone::Spare);
    assert_eq!(zone(0.4501), Zone::Comfortable);
    assert_eq!(zone(0.75), Zone::Comfortable);
    assert_eq!(zone(0.7501), Zone::Tight);
    assert_eq!(zone(1.0), Zone::Tight);
    assert_eq!(zone(1.0001), Zone::CutShort);
    assert_eq!(zone(f64::NAN), Zone::CutShort);
}

// ---- fleet shares --------------------------------------------------------------------------

fn claim(id: u32, adaptive: bool, threads: u32) -> Claim {
    Claim {
        radio_id: id,
        adaptive,
        threads,
        heavy: false,
        in_qso: false,
    }
}

#[test]
fn shares_are_equal_spare_to_a_qso_then_the_lowest_id() {
    let mut c = vec![claim(3, true, 0), claim(1, true, 0), claim(2, true, 0)];
    let s = shares(10, &c);
    assert_eq!(s.values().sum::<u32>(), 10);
    assert_eq!(
        (s[&1], s[&2], s[&3]),
        (4, 3, 3),
        "the spare thread to the lowest id"
    );
    c[0].in_qso = true; // radio 3 is in a QSO
    let s = shares(10, &c);
    assert_eq!(
        (s[&1], s[&2], s[&3]),
        (3, 3, 4),
        "the spare thread to the window in a QSO"
    );
    // Any order the claims arrive in: the same answer.
    let mut r = c.clone();
    r.reverse();
    assert_eq!(shares(10, &r), shares(10, &c));
}

#[test]
fn manual_windows_keep_theirs_heavy_decoders_take_one_and_everyone_gets_one() {
    let c = vec![
        claim(1, true, 0),
        claim(2, false, 6),
        Claim {
            heavy: true,
            ..claim(3, false, 0)
        },
        claim(4, true, 0),
    ];
    let s = shares(9, &c);
    assert_eq!(
        (s[&1], s[&4]),
        (1, 1),
        "9 - 6 manual - 1 heavy = 2, one each"
    );
    assert!(!s.contains_key(&2), "manual windows are not shared");
    // Over-committed: still at least one each.
    let s = shares(
        2,
        &[claim(1, true, 0), claim(2, false, 12), claim(3, true, 0)],
    );
    assert_eq!((s[&1], s[&3]), (1, 1));
    assert!(shares(8, &[claim(1, false, 4)]).is_empty());
}

#[test]
fn solo_is_this_window_alone() {
    let s = shares(12, &Solo { radio_id: 7 }.decode_claims());
    assert_eq!(s[&7], 12);
}

// ---- scenarios -----------------------------------------------------------------------------

#[test]
fn a_two_core_laptop_stays_at_easy_on_one_thread() {
    let (st, trace) = run(&mut Sim::new(2, 2_400.0), 200);
    assert_eq!((st.rung, st.threads), (Rung::Easy, 1));
    assert_eq!(changes(&trace), 0, "nothing to do: no changes at all");
}

#[test]
fn a_fast_machine_climbs_to_keen_and_then_ludicrous() {
    // Keen about 0.7 s on its settled threads: a fast machine on a quiet band.
    let (st, trace) = run(&mut Sim::new(16, 2_000.0), 200);
    let keen = first_at(&trace, Rung::Keen).expect("reaches Keen");
    let lud = first_at(&trace, Rung::Ludicrous).expect("reaches Ludicrous");
    assert!(keen <= 16, "Keen at pass {keen}");
    assert!(lud <= 40, "Ludicrous at pass {lud}");
    assert!(trace.iter().all(|t| t.obs.took_ms <= BUDGET), "never late");
    assert_eq!(st.rung, Rung::Ludicrous);
    assert!(st.threads <= budgets(16, CoresFree::Automatic, 0).room);
    assert!(trace[lud].plan.threads <= 12);
}

#[test]
fn keen_at_a_second_on_every_thread_never_enters_ludicrous() {
    // Keen on its whole base budget takes about a second: Ludicrous would not fit with margin.
    let (st, trace) = run(&mut Sim::new(8, 4_200.0), 300);
    assert!(first_at(&trace, Rung::Ludicrous).is_none());
    assert!(st.rung <= Rung::Keen);
    assert!(
        trace
            .iter()
            .skip(60)
            .all(|t| t.obs.took_ms <= BUDGET * 0.75),
        "settles comfortable"
    );
}

#[test]
fn cores_kept_free_is_never_used() {
    for (cores, choice, most) in [
        (8, CoresFree::Four, 4),
        (16, CoresFree::Half, 8),
        (4, CoresFree::Four, 1),
    ] {
        let mut sim = Sim::new(cores, 1_500.0);
        sim.cores_free = choice;
        let (_, trace) = run(&mut sim, 300);
        let used = trace.iter().map(|t| t.plan.threads).max().unwrap();
        assert!(used <= most, "{cores} cores, {choice:?}: used {used}");
        assert!(trace.iter().all(|t| t.plan.threads >= 1));
    }
}

#[test]
fn a_band_that_fills_steps_down_within_one_pass() {
    let mut sim = Sim::new(16, 2_000.0);
    sim.band = Box::new(|p| if p >= 150 { 3.0 } else { 1.0 });
    let (_, trace) = run(&mut sim, 220);
    let first_tight = trace
        .iter()
        .skip(150)
        .position(|t| t.obs.took_ms > 0.75 * BUDGET)
        .map(|i| i + 150)
        .expect("the fuller band is felt");
    let t = &trace[first_tight];
    assert!(t.reason.is_some(), "steps down on that very pass: {t:?}");
    let cut_short = trace.iter().skip(150).filter(|t| t.obs.stopped).count();
    assert!(cut_short <= 1, "at most one cut short: {cut_short}");
    assert!(
        trace
            .iter()
            .skip(170)
            .all(|t| t.obs.took_ms <= 0.75 * BUDGET),
        "settles again"
    );
}

#[test]
fn a_stutter_at_ludicrous_halves_threads_keeps_a_core_and_closes_ludicrous() {
    let mut st = AdaptiveState {
        rung: Rung::Ludicrous,
        threads: 12,
        ..AdaptiveState::default()
    };
    st.pass = 100;
    let limits = Limits {
        cores: 16,
        cores_free: CoresFree::Automatic,
        share: None,
        max_rung: Rung::Ludicrous,
        chosen_ceiling: false,
    };
    let obs = Observation {
        rung: Some(Rung::Ludicrous),
        threads: 12,
        took_ms: 700.0,
        budget_ms: BUDGET,
        screen: Screen::Stuttering,
        ..Observation::default()
    };
    assert_eq!(step(&mut st, &obs, &limits), Some(Reason::ScreenStuttered));
    assert_eq!(st.threads, 6, "halved the same pass");
    assert_eq!(st.learned_reserve, 1);
    assert_eq!(st.rung, Rung::Keen, "Ludicrous is left");
    assert!(st.ludicrous_closed_until >= st.pass + 80);
    assert!(st.no_add_until >= st.pass + 40);
}

#[test]
fn a_strained_pass_sheds_one_thread_and_keeps_the_depth() {
    let mut st = AdaptiveState {
        rung: Rung::Keen,
        threads: 6,
        ..AdaptiveState::default()
    };
    let obs = Observation {
        rung: Some(Rung::Keen),
        threads: 6,
        took_ms: 800.0,
        budget_ms: BUDGET,
        screen: Screen::Strained,
        ..Observation::default()
    };
    let limits = Limits {
        cores: 16,
        cores_free: CoresFree::Automatic,
        share: None,
        max_rung: Rung::Ludicrous,
        chosen_ceiling: false,
    };
    assert_eq!(step(&mut st, &obs, &limits), Some(Reason::ScreenStrained));
    assert_eq!((st.rung, st.threads), (Rung::Keen, 5));
}

#[test]
fn a_stutter_in_the_last_cycle_pulls_the_gate_in_rather_than_halving() {
    let mut st = AdaptiveState {
        rung: Rung::Keen,
        threads: 8,
        ..AdaptiveState::default()
    };
    let obs = Observation {
        rung: Some(Rung::Keen),
        threads: 8,
        took_ms: 1_200.0, // halving would make it Tight
        budget_ms: BUDGET,
        screen: Screen::Stuttering,
        peak_in_last_cycle: Some(true),
        ..Observation::default()
    };
    let limits = Limits {
        cores: 16,
        cores_free: CoresFree::Automatic,
        share: None,
        max_rung: Rung::Ludicrous,
        chosen_ceiling: false,
    };
    step(&mut st, &obs, &limits);
    assert_eq!(st.threads, 7, "one thread, not half");
    assert!((st.gate_pull - 0.15).abs() < 1e-9);
}

#[test]
fn a_window_dragged_across_a_pass_start_halves_that_pass_only() {
    let mut sim = Sim::new(16, 2_000.0);
    sim.handled = Box::new(|p| p == 120);
    let (_, trace) = run(&mut sim, 140);
    let before = trace[119].after;
    assert_eq!(trace[120].plan.threads, (before.1 / 2).max(1));
    assert_eq!(
        trace[121].plan.threads,
        trace[120].after.1.min(trace[121].plan.threads)
    );
    assert_eq!(trace[120].plan.rung, before.0, "depth unchanged");
}

#[test]
fn a_busy_machine_caps_threads_at_the_free_cores_less_one() {
    let mut sim = Sim::new(16, 2_000.0);
    sim.other = Box::new(|_| 10.0);
    let (_, trace) = run(&mut sim, 200);
    assert!(
        trace.iter().all(|t| t.plan.threads <= 5),
        "6 free cores: at most 5"
    );
}

#[test]
fn a_compile_that_comes_and_goes_sheds_threads_then_recovers() {
    let mut sim = Sim::new(16, 2_000.0);
    sim.other = Box::new(|p| if (100..140).contains(&p) { 12.0 } else { 0.0 });
    let (_, trace) = run(&mut sim, 260);
    assert!(trace.iter().skip(101).take(39).all(|t| t.plan.threads <= 3));
    let before = trace[99].after.0;
    let during: Vec<Rung> = trace.iter().skip(101).take(39).map(|t| t.after.0).collect();
    assert!(during.iter().all(|r| *r >= Rung::Easy), "{during:?}");
    assert!(
        trace[259].after.0 >= before.min(Rung::Keen),
        "recovers after it leaves"
    );
}

#[test]
fn a_hidden_window_never_enters_ludicrous() {
    let mut sim = Sim::new(16, 2_000.0);
    sim.screen_known = false;
    let (_, trace) = run(&mut sim, 300);
    assert!(first_at(&trace, Rung::Ludicrous).is_none());
    assert!(
        first_at(&trace, Rung::Keen).is_some(),
        "holds and climbs below it"
    );
}

#[test]
fn windows_opening_clamp_threads_the_same_pass() {
    let mut sim = Sim::new(16, 2_000.0);
    sim.share = Box::new(|p| match p {
        0..=99 => None,
        100..=159 => Some(4),
        _ => None,
    });
    let (_, trace) = run(&mut sim, 220);
    assert!(trace[100].plan.threads <= 4, "the same pass");
    assert!(trace.iter().skip(100).take(60).all(|t| t.plan.threads <= 4));
}

#[test]
fn a_pi_class_machine_drops_to_light() {
    // One core: Easy takes 6 s and Light 3 s. Easy cannot finish and Light is the faster.
    let (st, trace) = run(&mut Sim::new(1, 12_000.0), 40);
    assert_eq!(st.rung, Rung::Light);
    assert!(trace.iter().any(|t| t.reason == Some(Reason::AtFloor)));
}

#[test]
fn three_cut_short_passes_above_easy_fall_back_to_easy_and_hold() {
    let mut st = AdaptiveState {
        rung: Rung::Keen,
        threads: 6,
        ..AdaptiveState::default()
    };
    // The steps down are taken, but the decoder keeps running Keen (a broken wiring): fall back.
    let limits = Limits {
        cores: 16,
        cores_free: CoresFree::Automatic,
        share: None,
        max_rung: Rung::Ludicrous,
        chosen_ceiling: false,
    };
    let mut last = None;
    for _ in 0..3 {
        last = step(
            &mut st,
            &Observation {
                rung: Some(Rung::Keen),
                threads: 6,
                took_ms: 3_000.0,
                budget_ms: BUDGET,
                ..Observation::default()
            },
            &limits,
        );
    }
    assert_eq!(last, Some(Reason::FellBackToEasy));
    assert_eq!((st.rung, st.threads), (Rung::Easy, 1));
    assert_eq!(st.fallback_until, st.pass + 40);
}

#[test]
fn a_deferred_path_pass_runs_at_easy_and_is_not_counted() {
    let st = AdaptiveState {
        rung: Rung::Keen,
        threads: 6,
        ..AdaptiveState::default()
    };
    let limits = Limits {
        cores: 16,
        cores_free: CoresFree::Automatic,
        share: None,
        max_rung: Rung::Ludicrous,
        chosen_ceiling: false,
    };
    let p = plan(
        &st,
        &limits,
        &PrePass {
            deferred: true,
            ..PrePass::default()
        },
    );
    assert_eq!(
        (p.rung, p.threads),
        (Rung::Easy, 6),
        "Easy on the settled threads"
    );
    let mut after = st.clone();
    let r = step(
        &mut after,
        &Observation {
            deferred: true,
            took_ms: 1_400.0,
            budget_ms: 1_500.0,
            ..Observation::default()
        },
        &limits,
    );
    assert_eq!((r, after), (None, st), "not counted toward anything");
}

#[test]
fn ft4_steps_on_its_own_times_and_reaches_its_top_rung() {
    let mut f = Ft4State::default();
    assert_eq!(
        f.rung,
        Ft4Rung::Depth3,
        "starts where every preset runs today"
    );
    for _ in 0..4 {
        ft4_step(&mut f, 300.0);
    }
    assert_eq!(f.rung, Ft4Rung::Depth3Swl);
    assert_eq!(f.rung.knobs(), (3, true));
    // A Pi-class FT4: steps down on FT4's own times only.
    let mut f = Ft4State::default();
    assert_eq!(ft4_step(&mut f, 1_200.0), Some(Ft4Rung::Depth2));
    assert_eq!(ft4_step(&mut f, 1_300.0), Some(Ft4Rung::Depth1));
    assert_eq!(ft4_step(&mut f, 1_500.0), None, "the floor");
}

#[test]
fn context_changes_keep_the_rung_and_a_clock_jump_starts_over() {
    let mut st = AdaptiveState {
        rung: Rung::Keen,
        threads: 6,
        ..AdaptiveState::default()
    };
    st.holds[Rung::Ludicrous.idx()].until = 1_000;
    st.context_changed();
    assert_eq!((st.rung, st.threads), (Rung::Keen, 6));
    assert!(!st.on_hold(Rung::Ludicrous));
    st.clock_jumped();
    assert_eq!(st, AdaptiveState::default());
}

// ---- properties (seeded) -------------------------------------------------------------------

#[test]
fn step_is_total_and_the_invariants_hold_for_any_observation() {
    let mut rng = Lcg(42);
    let weird = [0.0, -1.0, f64::NAN, f64::INFINITY, 1e12, 1e-9];
    for case in 0..2_000u64 {
        let cores = 1 + (rng.next() * 64.0) as u32;
        let choice = [
            CoresFree::Automatic,
            CoresFree::Two,
            CoresFree::Four,
            CoresFree::Half,
        ][(rng.next() * 4.0) as usize];
        let limits = Limits {
            cores,
            cores_free: choice,
            share: (rng.next() < 0.3).then(|| (rng.next() * 8.0) as u32),
            max_rung: Rung::Ludicrous,
            chosen_ceiling: false,
        };
        let mut st = AdaptiveState::default();
        for _ in 0..60 {
            let pick = |r: &mut Lcg, scale: f64| {
                if r.next() < 0.1 {
                    weird[(r.next() * weird.len() as f64) as usize]
                } else {
                    r.next() * scale
                }
            };
            let obs = Observation {
                rung: Some(Rung::ALL[(rng.next() * 5.0) as usize]),
                threads: (rng.next() * 16.0) as u32,
                took_ms: pick(&mut rng, 3_000.0),
                budget_ms: pick(&mut rng, 2_500.0),
                stopped: rng.next() < 0.05,
                cycle_skipped: rng.next() < 0.1,
                screen: [
                    Screen::Clear,
                    Screen::Strained,
                    Screen::Stuttering,
                    Screen::Unknown,
                ][(rng.next() * 4.0) as usize],
                peak_in_last_cycle: (rng.next() < 0.5).then(|| rng.next() < 0.5),
                free_before: (rng.next() < 0.8).then(|| pick(&mut rng, f64::from(cores))),
                free_tail_min: (rng.next() < 0.8).then(|| pick(&mut rng, f64::from(cores))),
                efficiency: (rng.next() < 0.5).then(|| pick(&mut rng, 1.0)),
                deferred: rng.next() < 0.05,
            };
            let was = st.rung;
            let reason = step(&mut st, &obs, &limits);
            let b = budgets(cores, choice, st.learned_reserve);
            let pre = PrePass {
                free_before: obs.free_before,
                window_handled: rng.next() < 0.1,
                deferred: rng.next() < 0.05,
            };
            let p = plan(&st, &limits, &pre);
            assert!(p.threads >= 1, "case {case}");
            assert!(
                p.threads <= b.ceiling.max(1),
                "case {case}: {p:?} over {b:?}"
            );
            if cores > 1 {
                assert!(p.threads < cores, "case {case}: the last core is taken");
            }
            if let Some(s) = limits.share {
                assert!(p.threads <= s.max(1), "case {case}: over the share");
            }
            if let Some(c) = free_cap(pre.free_before) {
                assert!(p.threads <= c, "case {case}: over the free cap");
            }
            if p.rung == Rung::Ludicrous {
                assert!(st.clear_for_20() || reason != Some(Reason::WentLudicrous));
            }
            // (Light, cut short, may leave for an Easy predicted faster: its way out.)
            if obs.stopped && !obs.deferred && was != Rung::Light {
                assert_ne!(reason, Some(Reason::WentDeeper), "case {case}");
                assert_ne!(reason, Some(Reason::WentLudicrous), "case {case}");
            }
        }
    }
}

#[test]
fn a_stationary_load_settles_with_a_bounded_number_of_changes() {
    for (cores, keen) in [
        (2, 2_400.0),
        (4, 2_400.0),
        (8, 2_400.0),
        (16, 2_000.0),
        (32, 1_500.0),
    ] {
        let (_, trace) = run(&mut Sim::new(cores, keen), 400);
        let n = changes(&trace);
        assert!(n <= 40, "{cores} cores: {n} changes in 400 passes");
        let late = trace
            .iter()
            .skip(100)
            .filter(|t| t.obs.took_ms > 0.75 * BUDGET)
            .count();
        assert!(late <= 4, "{cores} cores: {late} tight passes once settled");
    }
}

#[test]
fn a_tight_or_cut_short_pass_is_never_followed_by_a_step_up() {
    let mut sim = Sim::new(16, 2_000.0);
    sim.band = Box::new(|p| if p % 37 < 3 { 3.5 } else { 1.0 });
    let (_, trace) = run(&mut sim, 400);
    for t in &trace {
        if t.obs.took_ms > 0.75 * BUDGET || t.obs.stopped {
            assert!(
                !matches!(t.reason, Some(Reason::WentDeeper | Reason::WentLudicrous)),
                "{t:?}"
            );
        }
    }
}

// ---- review fixes ---------------------------------------------------------------------------

fn lim(cores: u32) -> Limits {
    Limits {
        cores,
        cores_free: CoresFree::Automatic,
        share: None,
        max_rung: Rung::Ludicrous,
        chosen_ceiling: false,
    }
}

/// A pass at the state's own rung and threads, `ms` long, with `screen`, free cores known.
fn pass_obs(st: &AdaptiveState, ms: f64, screen: Screen) -> Observation {
    Observation {
        rung: Some(st.rung),
        threads: st.threads,
        took_ms: ms,
        budget_ms: BUDGET,
        screen,
        free_before: Some(14.0),
        free_tail_min: Some(6.0),
        efficiency: Some(0.9),
        ..Observation::default()
    }
}

/// [`step`] with [`pass_obs`].
fn feed(st: &mut AdaptiveState, ms: f64, screen: Screen, l: &Limits) -> Option<Reason> {
    let o = pass_obs(st, ms, screen);
    step(st, &o, l)
}

fn keen(threads: u32) -> AdaptiveState {
    AdaptiveState {
        rung: Rung::Keen,
        threads,
        ..AdaptiveState::default()
    }
}

#[test]
fn ludicrous_is_entered_only_after_20_clear_passes_with_free_cores_known() {
    // 30 Spare passes at Keen, clear but for three hidden ones in the middle: no 20 clear in a
    // row, so not entered (a hidden pass neither counts as clear nor is skipped over).
    let mut st = keen(6);
    for i in 0..30 {
        let screen = if (15..18).contains(&i) {
            Screen::Unknown
        } else {
            Screen::Clear
        };
        let r = feed(&mut st, 500.0, screen, &lim(16));
        assert_ne!(
            r,
            Some(Reason::WentLudicrous),
            "pass {i}: the window was hidden"
        );
    }
    // Free cores unknown: not entered either.
    let mut st = keen(6);
    for i in 0..30 {
        let o = Observation {
            free_before: None,
            ..pass_obs(&st, 500.0, Screen::Clear)
        };
        assert_ne!(
            step(&mut st, &o, &lim(16)),
            Some(Reason::WentLudicrous),
            "pass {i}"
        );
    }
    // Clear and known: entered.
    let mut st = keen(6);
    let entered = (0..30)
        .any(|_| feed(&mut st, 500.0, Screen::Clear, &lim(16)) == Some(Reason::WentLudicrous));
    assert!(entered);
}

fn ludicrous(threads: u32) -> AdaptiveState {
    let mut st = AdaptiveState {
        rung: Rung::Ludicrous,
        threads,
        ..AdaptiveState::default()
    };
    st.pass = 50;
    st.entered_at = 10;
    st
}

#[test]
fn a_tight_pass_at_ludicrous_adds_a_thread_only_when_clear_and_not_busy_and_only_once() {
    let tight = 1_700.0;
    // Stuttering: no thread added.
    let mut st = ludicrous(8);
    let r = feed(&mut st, tight, Screen::Stuttering, &lim(16));
    assert_ne!(r, Some(Reason::AddedCores));
    assert!(st.threads <= 8);
    // Starved: no thread added.
    let mut st = ludicrous(8);
    let o = Observation {
        efficiency: Some(0.3),
        ..pass_obs(&st, tight, Screen::Clear)
    };
    assert_ne!(step(&mut st, &o, &lim(16)), Some(Reason::AddedCores));
    // Clear and not busy: one thread, once; a second Tight pass leaves Ludicrous.
    let mut st = ludicrous(8);
    assert_eq!(
        feed(&mut st, tight, Screen::Clear, &lim(16)),
        Some(Reason::AddedCores)
    );
    assert_eq!(st.threads, 9);
    feed(&mut st, tight, Screen::Clear, &lim(16));
    assert_eq!(
        st.rung,
        Rung::Keen,
        "the second Tight pass leaves Ludicrous"
    );
}

#[test]
fn a_mid_size_box_does_not_lock_at_light_on_one_thread() {
    // 8 cores, Keen 4.2 s on one thread: Easy on one thread is about 2.1 s, Tight. Threads first.
    let (st, trace) = run(&mut Sim::new(8, 4_200.0), 300);
    assert_ne!(
        (st.rung, st.threads),
        (Rung::Light, 1),
        "{:?}",
        trace.last()
    );
    assert!(
        st.rung >= Rung::Easy && st.threads > 1,
        "{:?}",
        (st.rung, st.threads)
    );
    assert!(trace.iter().skip(60).all(|t| t.plan.rung >= Rung::Easy));
}

#[test]
fn light_only_when_easy_on_its_whole_base_budget_is_tight_and_light_is_faster() {
    // A 4-core Pi-class box: Easy on its whole base budget (2 threads: automatic leaves the
    // window a core) is still Tight, but Light on one thread would be slower still, so it stays
    // at Easy on 2.
    let (st, trace) = run(&mut Sim::new(4, 25_000.0), 80);
    assert_eq!((st.rung, st.threads), (Rung::Easy, 2));
    assert!(trace.iter().all(|t| t.plan.rung >= Rung::Easy));
    // Two cores (Easy's base budget is one thread): Light is faster, so it goes there.
    let (st, _) = run(&mut Sim::new(2, 25_000.0), 80);
    assert_eq!(st.rung, Rung::Light);
}

/// Changes in passes 200-400 of a stationary run.
fn late_changes(sim: &mut Sim) -> usize {
    let (_, trace) = run(sim, 400);
    trace
        .iter()
        .skip(200)
        .filter(|t| t.reason.is_some())
        .count()
}

#[test]
fn a_stationary_load_does_not_flap_hidden_or_visible() {
    for (cores, keen) in [
        (2, 2_400.0),
        (4, 2_400.0),
        (4, 1_500.0),
        (8, 2_400.0),
        (16, 2_000.0),
        (32, 1_500.0),
    ] {
        for hidden in [false, true] {
            let mut sim = Sim::new(cores, keen);
            sim.screen_known = !hidden;
            let n = late_changes(&mut sim);
            assert!(
                n <= 2,
                "{cores} cores, keen {keen}, hidden {hidden}: {n} changes in passes 200-400"
            );
        }
    }
}

#[test]
fn ft4_holds_and_backs_off_and_a_cut_short_steps_two() {
    // Times that sit where one rung is Spare and the next Tight: without holds it flaps.
    let mut f = Ft4State::default();
    let mut changes = 0;
    for _ in 0..400 {
        let ms = match f.rung {
            Ft4Rung::Depth3Swl => 1_100.0,
            Ft4Rung::Depth3 => 300.0,
            Ft4Rung::Depth2 => 250.0,
            Ft4Rung::Depth1 => 200.0,
        };
        if ft4_step(&mut f, ms).is_some() {
            changes += 1;
        }
    }
    assert!(changes <= 20, "{changes} changes in 400 FT4 passes");
    let mut f = Ft4State::default();
    assert_eq!(
        ft4_step(&mut f, 1_600.0),
        Some(Ft4Rung::Depth1),
        "cut short: two rungs"
    );
    // Predicted from the worst of the last 4, not the last one.
    let mut f = Ft4State::default();
    for ms in [620.0, 300.0, 300.0, 300.0] {
        ft4_step(&mut f, ms);
    }
    assert_eq!(
        f.rung,
        Ft4Rung::Depth3,
        "620 ms × 1.3 × 1.25 is over 70 % of 1.4 s"
    );
}

#[test]
fn a_stopped_pass_is_cut_short_even_with_a_skipped_cycle_and_a_tight_one_stays_tight() {
    let mut st = keen(6);
    let o = Observation {
        stopped: true,
        cycle_skipped: true,
        ..pass_obs(&st, 900.0, Screen::Clear)
    };
    assert_eq!(step(&mut st, &o, &lim(16)), Some(Reason::CutShort));
    let mut st = keen(6);
    let o = Observation {
        cycle_skipped: true,
        ..pass_obs(&st, 1_700.0, Screen::Clear)
    };
    assert_eq!(step(&mut st, &o, &lim(16)), Some(Reason::NearDeadline));
}

#[test]
fn gated_passes_count_only_at_the_current_rung() {
    let mut st = AdaptiveState {
        rung: Rung::Deeper,
        threads: 4,
        ..AdaptiveState::default()
    };
    // Six gated passes at Deeper, then Keen is entered.
    for _ in 0..6 {
        let o = Observation {
            cycle_skipped: true,
            ..pass_obs(&st, 900.0, Screen::Clear)
        };
        step(&mut st, &o, &lim(16));
    }
    st.rung = Rung::Keen;
    st.threads = 4;
    st.entered_at = st.pass;
    // One comfortable gated pass at Keen: not "gated often" there, so no step down.
    let o = Observation {
        cycle_skipped: true,
        ..pass_obs(&st, 900.0, Screen::Clear)
    };
    assert_eq!(step(&mut st, &o, &lim(16)), None);
    assert_eq!(st.rung, Rung::Keen);
}

#[test]
fn free_cores_short_in_the_tail_counts_only_since_the_last_thread_change() {
    let mut st = keen(6);
    let short = |st: &AdaptiveState| Observation {
        free_tail_min: Some(0.0),
        ..pass_obs(st, 900.0, Screen::Clear)
    };
    {
        let o = short(&st);
        step(&mut st, &o, &lim(16))
    };
    assert_eq!(
        {
            let o = short(&st);
            step(&mut st, &o, &lim(16))
        },
        Some(Reason::MachineBusy)
    );
    assert_eq!(st.threads, 5);
    // The very next pass is the first on 5 threads: it alone does not shed another.
    assert_eq!(
        {
            let o = short(&st);
            step(&mut st, &o, &lim(16))
        },
        None
    );
    assert_eq!(st.threads, 5);
}

#[test]
fn a_broken_invariant_falls_back_to_easy() {
    // More than one thread on Light is a fault (more than the ceiling is clamped, not a fault).
    let mut st = AdaptiveState {
        rung: Rung::Light,
        threads: 3,
        ..AdaptiveState::default()
    };
    assert_eq!(
        feed(&mut st, 900.0, Screen::Clear, &lim(16)),
        Some(Reason::FellBackToEasy)
    );
    assert_eq!((st.rung, st.threads), (Rung::Easy, 1));
}

#[test]
fn predictions_rescale_from_the_threads_the_pass_ran_on() {
    // A pass the operator's drag halved (3 threads, not the settled 6) stutters in its last
    // cycle; halving the settled 6 is judged from what ran, 3, not from 6.
    let mut st = keen(6);
    let o = Observation {
        threads: 3,
        peak_in_last_cycle: Some(true),
        ..pass_obs(&st, 1_100.0, Screen::Stuttering)
    };
    step(&mut st, &o, &lim(16));
    // From 3 threads, 1.1 s on 3 is about 0.95 s on 6 halved to 3: not Tight, so the ordinary
    // stutter rule halves (the gate is not pulled).
    assert_eq!(st.threads, 3);
    assert_eq!(st.gate_pull, 0.0);
}

#[test]
fn threads_buy_time_a_held_pass_adds_a_thread_toward_the_next_rung() {
    // Rule 8b: Easy on one thread at 1.2 s (Comfortable, never Spare) on 16 cores takes threads.
    let mut st = AdaptiveState::default();
    let mut added = false;
    for _ in 0..4 {
        added |= feed(&mut st, 1_200.0, Screen::Clear, &lim(16)) == Some(Reason::AddedCores);
    }
    assert!(added && st.threads == 2, "{st:?}");
    // Not on a hidden window toward Ludicrous (unreachable there).
    let mut st = keen(6);
    for _ in 0..12 {
        let r = feed(&mut st, 1_200.0, Screen::Unknown, &lim(16));
        assert_ne!(r, Some(Reason::AddedCores));
    }
}

// ---- review fixes, second round -------------------------------------------------------------

#[test]
fn a_strained_easy_box_does_not_add_and_shed_every_pass() {
    // 3 cores, Keen 4.2 s on one thread: Easy is Tight, and every added thread strains the screen.
    // Easy on its most threads stays Tight, so it drops to Light; Light learns how much dearer
    // Easy really is and which thread count strained the screen, so it does not bounce back.
    let (st, trace) = run(&mut Sim::new(3, 4_200.0), 400);
    let n = trace
        .iter()
        .skip(200)
        .filter(|t| t.reason.is_some())
        .count();
    assert!(
        n <= 2,
        "{n} changes in passes 200-400; ends {:?}",
        (st.rung, st.threads)
    );
    // Never adds on a pass whose screen strained or stuttered.
    for t in &trace {
        if matches!(t.obs.screen, Screen::Strained | Screen::Stuttering) {
            assert_ne!(t.reason, Some(Reason::AddedCores), "{t:?}");
        }
    }
}

#[test]
fn a_band_spike_and_recovery_returns_to_the_rung_it_left() {
    for (cores, keen) in [(4, 2_400.0), (8, 2_400.0), (16, 2_000.0), (32, 1_500.0)] {
        let mut sim = Sim::new(cores, keen);
        sim.band = Box::new(|p| if (150..190).contains(&p) { 6.0 } else { 1.0 });
        let (st, trace) = run(&mut sim, 600);
        let before = trace[149].after.0;
        assert!(
            st.rung >= before.min(Rung::Keen),
            "{cores} cores: was {before:?} before the spike, ends {:?}",
            (st.rung, st.threads)
        );
        assert_ne!(
            (st.rung, st.threads),
            (Rung::Light, 1),
            "{cores} cores: stuck at Light"
        );
    }
}

#[test]
fn light_steps_up_to_easy_on_the_threads_easy_needs() {
    // Light on one thread at 1.1 s on 8 cores: Easy (1.6x) on one thread would not stay
    // Comfortable, on two it does.
    let mut st = AdaptiveState {
        rung: Rung::Light,
        threads: 1,
        ..AdaptiveState::default()
    };
    let mut r = None;
    for _ in 0..4 {
        r = feed(&mut st, 1_100.0, Screen::Clear, &lim(8));
    }
    assert_eq!(r, Some(Reason::WentDeeper));
    assert_eq!(st.rung, Rung::Easy);
    assert_eq!(st.threads, 2, "the fewest that fit");
}

#[test]
fn ludicrous_on_a_small_room_budget_does_not_flap() {
    for (cores, choice, keen) in [(6, CoresFree::Two, 1_100.0), (8, CoresFree::Half, 1_600.0)] {
        for hidden in [false, true] {
            let mut sim = Sim::new(cores, keen);
            sim.cores_free = choice;
            sim.screen_known = !hidden;
            let n = late_changes(&mut sim);
            assert!(
                n <= 2,
                "{cores} cores {choice:?} hidden {hidden}: {n} changes in 200-400"
            );
        }
    }
}

#[test]
fn a_smaller_ceiling_clamps_rather_than_faulting() {
    // The operator keeps four cores free on an 8-core box while Keen runs on 6: clamp, no fault.
    let mut st = keen(6);
    let l = Limits {
        cores: 8,
        cores_free: CoresFree::Four,
        share: None,
        max_rung: Rung::Ludicrous,
        chosen_ceiling: false,
    };
    let r = feed(&mut st, 900.0, Screen::Clear, &l);
    assert_ne!(r, Some(Reason::FellBackToEasy));
    assert_eq!((st.rung, st.threads), (Rung::Keen, 4));
    // A thread count of zero is a fault.
    let mut st = keen(0);
    assert_eq!(
        feed(&mut st, 900.0, Screen::Clear, &lim(8)),
        Some(Reason::FellBackToEasy)
    );
}

#[test]
fn an_always_stuttering_box_reports_only_real_changes_and_caps_the_reserve() {
    let mut st = AdaptiveState::default();
    let mut reasons = 0;
    for _ in 0..200 {
        if feed(&mut st, 900.0, Screen::Stuttering, &lim(4)).is_some() {
            reasons += 1;
        }
    }
    assert!(
        reasons <= 4,
        "{reasons} reasons with nothing left to change"
    );
    assert!(st.learned_reserve <= 3, "{}", st.learned_reserve);
}

#[test]
fn add_backoff_decays_after_clean_adds_and_resets_on_a_context_change() {
    let mut st = keen(4);
    st.add_backoff = 160;
    st.last_added_at = Some(st.pass);
    for _ in 0..6 {
        feed(&mut st, 1_000.0, Screen::Unknown, &lim(16));
    }
    assert!(st.add_backoff < 160, "{}", st.add_backoff);
    st.add_backoff = 320;
    st.context_changed();
    assert_eq!(st.add_backoff, 20);
}

#[test]
fn gated_passes_count_only_since_entering_the_rung() {
    let mut st = keen(4);
    let gated = |st: &AdaptiveState| Observation {
        cycle_skipped: true,
        ..pass_obs(st, 900.0, Screen::Unknown)
    };
    for _ in 0..4 {
        let o = gated(&st);
        step(&mut st, &o, &lim(16));
    }
    // Re-entered at the same rung (a step down and back up): the old gated passes do not count,
    // so two more are not "more than half of the last 8".
    st.entered_at = st.pass;
    for _ in 0..2 {
        let o = gated(&st);
        assert_eq!(step(&mut st, &o, &lim(16)), None);
    }
    assert_eq!(st.rung, Rung::Keen);
}

#[test]
fn a_deferred_pass_runs_on_no_more_than_easys_cap() {
    // Ludicrous on 7 threads on 8 cores (room 7, base 6), then with a share of 3: the deferred pass
    // is Easy, on no more than Easy's cap.
    let mut st = keen(7);
    st.rung = Rung::Ludicrous;
    let p = plan(
        &st,
        &lim(8),
        &PrePass {
            deferred: true,
            ..PrePass::default()
        },
    );
    assert_eq!((p.rung, p.threads), (Rung::Easy, 6));
    let l = Limits {
        cores: 8,
        cores_free: CoresFree::Automatic,
        share: Some(3),
        max_rung: Rung::Ludicrous,
        chosen_ceiling: false,
    };
    let p = plan(
        &st,
        &l,
        &PrePass {
            deferred: true,
            ..PrePass::default()
        },
    );
    assert_eq!((p.rung, p.threads), (Rung::Easy, 3));
}

// ---- review fixes, third round ---------------------------------------------------------------

fn light() -> AdaptiveState {
    AdaptiveState {
        rung: Rung::Light,
        threads: 1,
        ..AdaptiveState::default()
    }
}

#[test]
fn light_comfortable_on_a_big_box_returns_to_easy_on_more_threads() {
    // Light on one thread at 1.5 s of 2.1 (Comfortable, never Spare) on 16 cores.
    let mut st = light();
    let back = (0..40)
        .any(|_| feed(&mut st, 1_500.0, Screen::Clear, &lim(16)) == Some(Reason::WentDeeper));
    assert!(back, "{st:?}");
    assert_eq!(st.rung, Rung::Easy);
    assert!(st.threads >= 2, "{}", st.threads);
}

#[test]
fn light_returns_to_easy_on_one_thread_whatever_the_screen_on_two_cores() {
    // Easy on one thread adds no cores, so a strained screen does not keep Light.
    let mut st = light();
    let back = (0..40)
        .any(|_| feed(&mut st, 700.0, Screen::Strained, &lim(2)) == Some(Reason::WentDeeper));
    assert!(back, "{st:?}");
    assert_eq!((st.rung, st.threads), (Rung::Easy, 1));
}

#[test]
fn a_tight_stuttering_pass_at_easy_never_adds_a_thread() {
    let mut st = AdaptiveState {
        threads: 2,
        ..AdaptiveState::default()
    };
    for _ in 0..10 {
        let r = feed(&mut st, 1_700.0, Screen::Stuttering, &lim(16));
        assert_ne!(r, Some(Reason::AddedCores));
    }
}

#[test]
fn plan_never_runs_a_rung_on_more_than_its_own_cap() {
    // Easy holding 12 threads on 8 cores (base 6): planned on 6. Light on 3: planned on 1.
    let st = AdaptiveState {
        threads: 12,
        ..AdaptiveState::default()
    };
    assert_eq!(plan(&st, &lim(8), &PrePass::default()).threads, 6);
    let st = AdaptiveState {
        rung: Rung::Light,
        threads: 3,
        ..AdaptiveState::default()
    };
    assert_eq!(plan(&st, &lim(8), &PrePass::default()).threads, 1);
}

#[test]
fn after_a_load_spike_a_slow_box_does_not_stay_at_light() {
    for (cores, keen) in [
        (8, 6_000.0),
        (16, 6_000.0),
        (32, 6_000.0),
        (2, 1_500.0),
        (2, 3_000.0),
    ] {
        let mut sim = Sim::new(cores, keen);
        sim.other = Box::new(move |p| {
            if (100..160).contains(&p) {
                f64::from(cores) - 0.5
            } else {
                0.0
            }
        });
        let (st, trace) = run(&mut sim, 700);
        let before = trace[99].after;
        assert!(
            st.rung >= Rung::Easy.min(before.0),
            "{cores} cores keen {keen}: was {before:?}, ends {:?}",
            (st.rung, st.threads)
        );
    }
}

// ---- review fixes, fourth round ---------------------------------------------------------------

#[test]
fn slow_boxes_settle_without_a_light_easy_bounce() {
    // 1 to 4 cores at Keen 3.6 to 6.0 s: Easy is Tight, Light holds; the learned Light-to-Easy
    // ratio keeps Light from trying Easy again and again.
    for cores in 1..=4u32 {
        for keen in [3_600.0, 4_200.0, 4_800.0, 6_000.0] {
            let (_, trace) = run(&mut Sim::new(cores, keen), 800);
            let n = trace
                .iter()
                .skip(400)
                .filter(|t| t.reason.is_some())
                .count();
            assert!(
                n <= 2,
                "{cores} cores, keen {keen}: {n} changes in passes 400-800"
            );
        }
    }
    // The 3-core strained box is back to two changes at most.
    let (_, trace) = run(&mut Sim::new(3, 4_200.0), 800);
    let n = trace
        .iter()
        .skip(400)
        .filter(|t| t.reason.is_some())
        .count();
    assert!(n <= 2, "3 cores strained: {n}");
}

#[test]
fn light_learns_how_much_dearer_easy_really_is() {
    let mut st = light();
    // Light at 0.9 s on one thread on 2 cores: the table (1.6) says Easy fits.
    let up =
        (0..8).any(|_| feed(&mut st, 900.0, Screen::Clear, &lim(2)) == Some(Reason::WentDeeper));
    assert!(up && st.rung == Rung::Easy);
    // Easy really takes 2.2 s: Tight, a ratio of about 2.4, bounded to twice the table (3.2).
    feed(&mut st, 2_000.0, Screen::Clear, &lim(2));
    let r = st
        .light_easy_ratio
        .expect("learned from the first Easy pass");
    assert!((2.0..=3.2).contains(&r), "{r}");
}

#[test]
fn a_strained_light_does_not_step_up_when_easy_needs_more_threads() {
    // Light at 1.1 s on 16 cores: Easy needs 2 threads, and the screen is strained.
    let mut st = light();
    for _ in 0..12 {
        assert_ne!(
            feed(&mut st, 1_100.0, Screen::Strained, &lim(16)),
            Some(Reason::WentDeeper)
        );
    }
    assert_eq!(st.rung, Rung::Light);
}

fn capped(cores: u32, max: Rung) -> Limits {
    Limits {
        max_rung: max,
        chosen_ceiling: false,
        ..lim(cores)
    }
}

#[test]
fn a_fast_box_with_easy_as_the_deepest_rung_never_goes_past_it_and_settles() {
    let mut sim = Sim::new(16, 2_000.0);
    sim.max_rung = Box::new(|_| Rung::Easy);
    let (st, trace) = run(&mut sim, 400);
    assert!(trace
        .iter()
        .all(|t| t.plan.rung <= Rung::Easy && t.after.0 <= Rung::Easy));
    assert_eq!(st.rung, Rung::Easy);
    let n = trace
        .iter()
        .skip(200)
        .filter(|t| t.reason.is_some())
        .count();
    assert!(n <= 2, "{n} changes in passes 200-400");
}

#[test]
fn plan_runs_no_deeper_than_the_deepest_rung_allowed() {
    // Ludicrous on 7 of 8 cores, with Easy the deepest allowed: Easy, on Easy's cap (6).
    let mut st = keen(7);
    st.rung = Rung::Ludicrous;
    let p = plan(&st, &capped(8, Rung::Easy), &PrePass::default());
    assert_eq!((p.rung, p.threads), (Rung::Easy, 6));
    let p = plan(&keen(6), &capped(16, Rung::Deeper), &PrePass::default());
    assert_eq!(p.rung, Rung::Deeper);
}

#[test]
fn lowering_the_deepest_rung_mid_run_clamps_at_once_without_noise() {
    let mut sim = Sim::new(16, 2_000.0);
    sim.max_rung = Box::new(|p| {
        if p >= 200 {
            Rung::Easy
        } else {
            Rung::Ludicrous
        }
    });
    let (_, trace) = run(&mut sim, 300);
    assert!(
        trace[199].after.0 > Rung::Easy,
        "premise: deeper than Easy before"
    );
    assert!(trace[200].plan.rung <= Rung::Easy, "the very next pass");
    assert!(trace.iter().skip(200).all(|t| t.after.0 <= Rung::Easy));
    let n = trace
        .iter()
        .skip(200)
        .take(20)
        .filter(|t| t.reason.is_some())
        .count();
    assert!(n <= 2, "{n} reasons in the 20 passes after");
}

// ---- final review round ----------------------------------------------------------------------

#[test]
fn a_one_off_strain_holds_a_thread_count_for_a_while_not_for_the_session() {
    // 4 cores, Keen 5.0 s: Easy settles on 2 threads (about 71 %). A one-off strain right after the
    // first thread was added, then a band spike 500 passes later that sends it to Light.
    let mut sim = Sim::new(4, 5_000.0);
    sim.forced = Box::new(|p| (p == 1).then_some(Screen::Strained));
    sim.band = Box::new(|p| if (500..540).contains(&p) { 3.0 } else { 1.0 });
    let (st, trace) = run(&mut sim, 900);
    assert_eq!(
        trace[499].after,
        (Rung::Easy, 2),
        "premise: settled on Easy/2"
    );
    assert_eq!(
        (st.rung, st.threads),
        (Rung::Easy, 2),
        "back on Easy/2 once the hold expired"
    );
}

#[test]
fn small_kept_free_boxes_return_to_their_easy_count_after_a_spike() {
    for (cores, choice, keen) in [(4, CoresFree::Two, 5_000.0), (6, CoresFree::Half, 6_000.0)] {
        let mut sim = Sim::new(cores, keen);
        sim.cores_free = choice;
        // Two spikes: the first return from Light uses the table, the second the learned ratio.
        sim.band = Box::new(|p| {
            if (150..190).contains(&p) || (400..440).contains(&p) {
                3.0
            } else {
                1.0
            }
        });
        let (st, trace) = run(&mut sim, 800);
        let before = trace[149].after;
        assert_eq!(
            before.0,
            Rung::Easy,
            "premise: {cores} cores settled on Easy"
        );
        assert_eq!((st.rung, st.threads), before, "{cores} cores {choice:?}");
    }
}

#[test]
fn a_screen_that_always_stutters_still_lets_light_return_to_easy_on_one_thread() {
    let mut sim = Sim::new(1, 2_400.0);
    sim.forced = Box::new(|_| Some(Screen::Stuttering));
    sim.band = Box::new(|p| if (100..140).contains(&p) { 3.0 } else { 1.0 });
    let (st, _) = run(&mut sim, 400);
    assert_eq!((st.rung, st.threads), (Rung::Easy, 1));
}

#[test]
fn keen_as_the_deepest_rung_never_plans_settles_or_adds_toward_ludicrous() {
    let mut sim = Sim::new(16, 2_000.0);
    sim.max_rung = Box::new(|_| Rung::Keen);
    let (st, trace) = run(&mut sim, 400);
    assert!(trace
        .iter()
        .all(|t| t.plan.rung <= Rung::Keen && t.after.0 <= Rung::Keen));
    assert_eq!(st.rung, Rung::Keen);
    // At Keen, Spare or not, no thread is added toward a Ludicrous it may not enter.
    let at_keen = trace.iter().position(|t| t.after.0 == Rung::Keen).unwrap();
    let added = trace
        .iter()
        .skip(at_keen + 1)
        .filter(|t| t.reason == Some(Reason::AddedCores))
        .count();
    assert_eq!(added, 0, "threads added at Keen toward Ludicrous");
    let n = trace
        .iter()
        .skip(200)
        .filter(|t| t.reason.is_some())
        .count();
    assert!(n <= 2, "{n} changes in passes 200-400");
}

// ---- rv-a1's three exact changes ---------------------------------------------------------------

/// Feed passes at the state's own rung and threads until one returns `want`, at most `n`.
fn feed_until(
    st: &mut AdaptiveState,
    n: usize,
    ms: f64,
    screen: Screen,
    l: &Limits,
    want: Reason,
) -> bool {
    (0..n).any(|_| feed(st, ms, screen, l) == Some(want))
}

/// Feed `n` passes at the state's own rung and threads.
fn feed_n(
    st: &mut AdaptiveState,
    n: usize,
    ms: f64,
    screen: Screen,
    l: &Limits,
) -> Vec<Option<Reason>> {
    (0..n).map(|_| feed(st, ms, screen, l)).collect()
}

#[test]
fn clean_adds_wind_the_strain_backoff_back_down() {
    // 8 strains have doubled the hold 8 times; 8 clean adds wind it back to nothing.
    let mut st = AdaptiveState {
        threads: 2,
        ..AdaptiveState::default()
    };
    st.strain_backoff = 8;
    for _ in 0..8 {
        st.last_added_at = Some(st.pass);
        feed_n(&mut st, 5, 1_400.0, Screen::Clear, &lim(4));
    }
    assert_eq!(st.strain_backoff, 0);
    // Then a spike sends it to Light, and a step back up onto 2 threads strains once: the hold is
    // 20 passes, not hours, so it is back on Easy within 40.
    st.rung = Rung::Light;
    st.threads = 1;
    let up = feed_until(
        &mut st,
        8,
        1_250.0,
        Screen::Clear,
        &lim(4),
        Reason::WentDeeper,
    );
    assert!(up && st.threads == 2, "{st:?}");
    assert_eq!(
        feed(&mut st, 1_500.0, Screen::Strained, &lim(4)),
        Some(Reason::ScreenStrained)
    );
    assert_eq!(st.rung, Rung::Light);
    let back = feed_until(
        &mut st,
        40,
        1_250.0,
        Screen::Clear,
        &lim(4),
        Reason::WentDeeper,
    );
    assert!(back, "{st:?}");
    // A context change starts the strain memory over.
    st.strain_backoff = 5;
    st.context_changed();
    assert_eq!((st.strain_backoff, st.strained_at), (0, None));
}

#[test]
fn the_ratio_is_learned_from_the_fastest_easy_pass_of_the_visit() {
    // 5 cores (Easy's base budget 3), Keen 5 s: Light/1 1.25 s, Easy/2 1.5 s. The first Easy pass after the return is
    // spiked 2.5x; the visit's next pass (Easy/3, which strains) is not.
    let mut st = light();
    let up = feed_until(
        &mut st,
        8,
        1_250.0,
        Screen::Clear,
        &lim(5),
        Reason::WentDeeper,
    );
    assert!(up && (st.rung, st.threads) == (Rung::Easy, 2));
    feed(&mut st, 3_750.0, Screen::Clear, &lim(5));
    assert_eq!(
        (st.rung, st.threads),
        (Rung::Easy, 3),
        "Easy adds a thread first"
    );
    feed(&mut st, 1_167.0, Screen::Strained, &lim(5));
    assert_eq!(
        st.rung,
        Rung::Light,
        "the strained trial goes back to Light"
    );
    let r = st.light_easy_ratio.unwrap();
    assert!(
        (1.9..=2.1).contains(&r),
        "learned from the fastest pass, not the spiked one: {r}"
    );
    let back = feed_until(
        &mut st,
        60,
        1_250.0,
        Screen::Clear,
        &lim(5),
        Reason::WentDeeper,
    );
    assert!(back);
    assert_eq!((st.rung, st.threads), (Rung::Easy, 2));
}

#[test]
fn a_box_whose_light_is_slower_than_its_easy_stays_at_easy() {
    // 8 cores, Keen 9 s: Easy on 6 threads about 1.5 s, Light on one about 2.25 s. A band spike.
    let mut sim = Sim::new(8, 9_000.0);
    sim.band = Box::new(|p| if (150..190).contains(&p) { 2.5 } else { 1.0 });
    let (st, trace) = run(&mut sim, 400);
    assert_eq!(st.rung, Rung::Easy, "{:?}", trace.last());
    assert!(st.threads >= 4, "{}", st.threads);
}

#[test]
fn a_box_already_stuck_at_light_slower_than_easy_escapes() {
    // Light on one thread cut short every pass (2.25 s of 2.1) on 8 cores: Easy on enough
    // threads is predicted faster, so it goes there.
    let mut st = light();
    let r = feed_until(
        &mut st,
        8,
        2_250.0,
        Screen::Clear,
        &lim(8),
        Reason::WentDeeper,
    );
    assert!(r, "{st:?}");
    assert_eq!(st.rung, Rung::Easy);
    assert!(st.threads >= 4, "{}", st.threads);
}

#[test]
fn a_box_with_no_fitting_count_still_leaves_light_for_a_faster_easy() {
    // 12 cores keeping half free, Keen 14 s: no Easy thread count is predicted Comfortable, but
    // Easy on its whole base budget (6) is faster than Light. A compile window, then normal load.
    let mut sim = Sim::new(12, 14_000.0);
    sim.cores_free = CoresFree::Half;
    sim.other = Box::new(|p| if (100..160).contains(&p) { 10.0 } else { 0.0 });
    let (st, trace) = run(&mut sim, 400);
    assert_eq!((st.rung, st.threads), (Rung::Easy, 6), "{:?}", trace.last());
}

// ---- GitHub issue 583: the shipped CPU guard's three complaints, against this controller --------
//
// The shipped guard steps the preset down one on a single full pass over 2.1 s and never steps it
// back up, and its floor, Easy, runs on one thread. These pin what the controller does instead
// in the same situations. They say nothing about the shipped guard, which this module does not
// replace until the step that wires it.

/// A settled 8-thread box: the pass it stood on before a spike, and how many passes it took to
/// stand there again after it.
fn spike_and_back(sim: &mut Sim, spike_at: u64, passes: u64) -> (Vec<Trace>, (Rung, u32), usize) {
    let (_, trace) = run(sim, passes);
    let before = trace[spike_at as usize - 1].after;
    let back = trace
        .iter()
        .skip(spike_at as usize)
        .position(|t| t.after.0 >= before.0)
        .expect("climbs back to the rung it stood on");
    (trace, before, back)
}

#[test]
fn issue_583_one_late_pass_does_not_cost_the_rest_of_the_session() {
    // An i7-7700-class box (8 threads) settled for 200 passes, then one pass four times as slow
    // as usual for a reason that is not the computer being too slow (an update, a virus scan, a
    // program starting): over the 2.1 s budget.
    let mut sim = Sim::new(8, 2_400.0);
    sim.band = Box::new(|p| if p == 200 { 4.0 } else { 1.0 });
    let (trace, before, back) = spike_and_back(&mut sim, 200, 400);
    assert!(
        before.0 >= Rung::Keen,
        "settled at Keen or deeper: {before:?}"
    );
    assert!(
        trace[200].obs.took_ms > BUDGET,
        "the spike is late: {:?}",
        trace[200]
    );
    assert!(
        trace[200].reason.is_some(),
        "it does step down on it: {:?}",
        trace[200]
    );
    // Keen again within 4 FT8 periods (one minute). Ludicrous, when that is where it stood,
    // takes longer by design: it is re-entered only after 20 passes in a row with the screen seen
    // clear and 8 with room to spare. Within 15 minutes either way, and still there at the end.
    let keen_again = trace
        .iter()
        .skip(200)
        .position(|t| t.after.0 >= before.0.min(Rung::Keen))
        .unwrap();
    assert!(keen_again <= 4, "Keen again after {keen_again} passes");
    assert!(back <= 60, "back after {back} passes");
    assert!(
        trace.last().unwrap().after.0 >= before.0,
        "{:?}",
        trace.last()
    );
    // No pass after the spike is late.
    assert!(
        trace.iter().skip(201).all(|t| t.obs.took_ms <= BUDGET),
        "late again after the spike"
    );
}

#[test]
fn issue_583_easy_on_a_busy_band_uses_the_cores_rather_than_one() {
    // The issue's station: 8 threads, Easy on one thread late on busy bands (2,113 to 3,101 ms
    // with 37 to 65 decodes against a usual 30). Here Easy on one thread is 1.5 s on a usual band
    // and 1.3 to 2 times that on a busy one, so one thread alone is late on most busy passes.
    // Checked with Easy as the deepest rung allowed (how the controller is first wired) and with
    // the whole ladder.
    for max in [Rung::Easy, Rung::Ludicrous] {
        let mut sim = Sim::new(8, 3_000.0);
        sim.max_rung = Box::new(move |_| max);
        sim.band = Box::new(|p| {
            if p < 40 {
                1.0
            } else {
                1.3 + 0.7 * ((p % 7) as f64 / 6.0)
            }
        });
        let one_thread_late = (40..400u64)
            .filter(|&p| 3_000.0 * work(Rung::Easy) * (sim.band)(p) > BUDGET)
            .count();
        assert!(
            one_thread_late > 150,
            "{max:?}: the busy band makes Easy/1 late"
        );
        let (_, trace) = run(&mut sim, 400);
        let late = trace
            .iter()
            .skip(40)
            .filter(|t| t.obs.took_ms > BUDGET)
            .count();
        assert!(late <= 1, "{max:?}: {late} late passes on the busy band");
        let last = trace.last().unwrap();
        assert!(
            last.after.0 >= Rung::Easy,
            "{max:?}: never below Easy: {last:?}"
        );
        assert!(last.after.1 > 1, "{max:?}: more than one thread: {last:?}");
        assert!(
            trace.iter().skip(60).all(|t| t.plan.threads > 1),
            "{max:?}: settled on more than one thread"
        );
    }
}

// ---- under the operator's chosen preset (the engine's first wiring) ------------------------

/// The limits the engine passes under a chosen preset, on 8 cores.
fn chosen(max_rung: Rung) -> Limits {
    Limits {
        cores: 8,
        cores_free: CoresFree::Automatic,
        share: None,
        max_rung,
        chosen_ceiling: true,
    }
}

/// One pass as the engine reports it: the time, the rung and threads it ran, nothing else.
fn timed(st: &mut AdaptiveState, limits: &Limits, took_ms: f64) -> Option<Reason> {
    let p = plan(st, limits, &PrePass::default());
    let obs = Observation {
        rung: Some(p.rung),
        threads: p.threads,
        took_ms,
        budget_ms: BUDGET,
        ..Observation::default()
    };
    step(st, &obs, limits)
}

#[test]
fn a_chosen_preset_starts_as_it_runs_today() {
    // Keen on WSJT-X's automatic count; Ludicrous on the room budget (never the last core).
    let st = AdaptiveState::starting_on(&chosen(Rung::Keen));
    assert_eq!((st.rung, st.threads), (Rung::Keen, auto_threads(8)));
    let st = AdaptiveState::starting_on(&chosen(Rung::Ludicrous));
    assert_eq!((st.rung, st.threads), (Rung::Ludicrous, 7));
    let st = AdaptiveState::starting_on(&chosen(Rung::Easy));
    assert_eq!((st.rung, st.threads), (Rung::Easy, auto_threads(8)));
}

#[test]
fn under_a_chosen_preset_spare_passes_never_trim_its_threads() {
    // Thrift is off: nothing under a chosen preset adds a trimmed thread back.
    for rung in [Rung::Easy, Rung::Keen, Rung::Ludicrous] {
        let l = chosen(rung);
        let mut st = AdaptiveState::starting_on(&l);
        let start = st.threads;
        for _ in 0..200 {
            timed(&mut st, &l, 300.0);
            assert_eq!((st.rung, st.threads), (rung, start), "{rung:?}");
        }
    }
}

#[test]
fn under_a_chosen_preset_a_pass_inside_the_budget_holds() {
    let l = chosen(Rung::Ludicrous);
    let mut st = AdaptiveState::starting_on(&l);
    for took in [1_600.0, 1_900.0, BUDGET] {
        timed(&mut st, &l, took);
        assert_eq!(st.rung, Rung::Ludicrous, "{took} ms is on time");
    }
}

#[test]
fn under_a_chosen_preset_a_late_pass_steps_down_one_preset_and_easy_is_the_floor() {
    let l = chosen(Rung::Ludicrous);
    let mut st = AdaptiveState::starting_on(&l);
    timed(&mut st, &l, 1_000.0); // the first pass, on time (#583: a late one is not counted)
    assert_eq!(timed(&mut st, &l, 3_000.0), Some(Reason::CutShort));
    assert_eq!(st.rung, Rung::Keen, "one preset, as the guard stepped");
    timed(&mut st, &l, 3_000.0);
    assert_eq!(st.rung, Rung::Easy, "Deeper is skipped");
    for _ in 0..10 {
        timed(&mut st, &l, 3_000.0);
        assert_eq!(st.rung, Rung::Easy, "never Light");
    }
}

#[test]
fn under_a_chosen_preset_on_time_passes_climb_back_over_the_presets_alone_to_the_choice() {
    let l = chosen(Rung::Ludicrous);
    let mut st = AdaptiveState::starting_on(&l);
    timed(&mut st, &l, 1_000.0);
    timed(&mut st, &l, 3_000.0);
    timed(&mut st, &l, 3_000.0);
    assert_eq!(st.rung, Rung::Easy);
    let mut seen = vec![st.rung];
    for _ in 0..240 {
        timed(&mut st, &l, 300.0);
        if seen.last() != Some(&st.rung) {
            seen.push(st.rung);
        }
    }
    assert_eq!(seen, [Rung::Easy, Rung::Keen, Rung::Ludicrous]);

    // Never past the chosen preset.
    let l = chosen(Rung::Keen);
    let mut st = AdaptiveState::starting_on(&l);
    for _ in 0..240 {
        timed(&mut st, &l, 100.0);
        assert_eq!(st.rung, Rung::Keen);
    }
}

#[test]
fn under_a_chosen_preset_a_strained_screen_keeps_ludicrous_closed() {
    let l = chosen(Rung::Ludicrous);
    let mut st = AdaptiveState::starting_on(&l);
    timed(&mut st, &l, 1_000.0);
    timed(&mut st, &l, 3_000.0);
    assert_eq!(st.rung, Rung::Keen);
    for _ in 0..240 {
        let p = plan(&st, &l, &PrePass::default());
        let obs = Observation {
            rung: Some(p.rung),
            threads: p.threads,
            took_ms: 300.0,
            budget_ms: BUDGET,
            screen: Screen::Strained,
            ..Observation::default()
        };
        step(&mut st, &obs, &l);
        assert_eq!(st.rung, Rung::Keen);
    }
}

// #583, the first pass: a decoder that has just started, or a band, mode or radio change, or a
// preset just picked, often runs its first counted pass cold (threads spun up, plans built, the
// retune's transient in the capture). That one pass is not counted when it is late.

/// The passes until the settled rung is `to`, at most `max`.
fn passes_until(st: &mut AdaptiveState, l: &Limits, took_ms: f64, to: Rung, max: u32) -> u32 {
    for n in 1..=max {
        timed(st, l, took_ms);
        if st.rung == to {
            return n;
        }
    }
    u32::MAX
}

#[test]
fn issue_583_the_first_pass_after_a_start_is_not_counted_when_late() {
    let l = chosen(Rung::Ludicrous);
    let mut st = AdaptiveState::starting_on(&l);
    // A deferred pass is never counted, so it does not use the first pass's grace up.
    let deferred = Observation {
        rung: Some(Rung::Easy),
        threads: 1,
        took_ms: 3_000.0,
        budget_ms: BUDGET,
        deferred: true,
        ..Observation::default()
    };
    assert_eq!(step(&mut st, &deferred, &l), None);
    assert_eq!(timed(&mut st, &l, 3_000.0), None, "the first counted pass");
    assert_eq!(st.rung, Rung::Ludicrous);
    assert_eq!(timed(&mut st, &l, 3_000.0), Some(Reason::CutShort));
    assert_eq!(st.rung, Rung::Keen, "the next late pass steps down");
}

#[test]
fn issue_583_an_on_time_first_pass_uses_the_grace_up() {
    let l = chosen(Rung::Ludicrous);
    let mut st = AdaptiveState::starting_on(&l);
    timed(&mut st, &l, 1_000.0);
    timed(&mut st, &l, 3_000.0);
    assert_eq!(st.rung, Rung::Keen);
}

#[test]
fn issue_583_the_first_pass_after_a_band_mode_or_radio_change_is_not_counted_when_late() {
    let l = chosen(Rung::Ludicrous);
    let mut st = AdaptiveState::starting_on(&l);
    for _ in 0..10 {
        timed(&mut st, &l, 1_000.0);
    }
    st.context_changed();
    assert_eq!(timed(&mut st, &l, 3_000.0), None);
    assert_eq!(st.rung, Rung::Ludicrous, "the first pass after the change");
    timed(&mut st, &l, 3_000.0);
    assert_eq!(st.rung, Rung::Keen, "the next late pass steps down");
    // And again at Keen: a change gives the next first pass the same grace.
    st.context_changed();
    timed(&mut st, &l, 3_000.0);
    assert_eq!(st.rung, Rung::Keen);
    timed(&mut st, &l, 3_000.0);
    assert_eq!(st.rung, Rung::Easy);
}

#[test]
fn issue_583_leaving_the_starting_preset_early_does_not_hold_it() {
    let l = chosen(Rung::Ludicrous);
    let mut st = AdaptiveState::starting_on(&l);
    timed(&mut st, &l, 1_000.0);
    timed(&mut st, &l, 3_000.0);
    assert_eq!(st.rung, Rung::Keen);
    assert!(!st.on_hold(Rung::Ludicrous), "no 40-pass hold");
    let n = passes_until(&mut st, &l, 300.0, Rung::Ludicrous, 200);
    assert!(
        n <= 10,
        "back after the normal on-time run, took {n} passes"
    );
}

#[test]
fn issue_583_leaving_the_starting_preset_late_in_the_session_does_not_hold_it() {
    let l = chosen(Rung::Ludicrous);
    let mut st = AdaptiveState::starting_on(&l);
    for _ in 0..30 {
        timed(&mut st, &l, 1_000.0);
    }
    timed(&mut st, &l, 3_000.0);
    assert_eq!(st.rung, Rung::Keen);
    assert!(!st.on_hold(Rung::Ludicrous), "no 40-pass hold");
    let n = passes_until(&mut st, &l, 300.0, Rung::Ludicrous, 200);
    assert!(
        n <= 10,
        "back after the normal on-time run, took {n} passes"
    );
}

#[test]
fn issue_583_a_ludicrous_climbed_back_to_is_held_as_before() {
    // The exemption is the starting preset's alone: a Ludicrous reached again by stepping up and
    // left at once is held, as before.
    let l = chosen(Rung::Ludicrous);
    let mut st = AdaptiveState::starting_on(&l);
    timed(&mut st, &l, 1_000.0);
    timed(&mut st, &l, 3_000.0);
    passes_until(&mut st, &l, 300.0, Rung::Ludicrous, 200);
    assert_eq!(st.rung, Rung::Ludicrous);
    timed(&mut st, &l, 3_000.0);
    assert_eq!(st.rung, Rung::Keen);
    assert!(st.on_hold(Rung::Ludicrous), "a bounce is held");
}

#[test]
fn issue_583_the_fail_safe_still_fires_on_three_late_passes_after_the_grace() {
    let l = chosen(Rung::Ludicrous);
    let mut st = AdaptiveState::starting_on(&l);
    // Passes already in flight on Ludicrous, all late: the first is the grace; three more past
    // the deadline above Easy fall back to Easy on one thread.
    let late = Observation {
        rung: Some(Rung::Ludicrous),
        threads: 7,
        took_ms: 3_000.0,
        budget_ms: BUDGET,
        ..Observation::default()
    };
    assert_eq!(step(&mut st, &late, &l), None, "the grace");
    assert_ne!(step(&mut st, &late, &l), Some(Reason::FellBackToEasy));
    assert_ne!(step(&mut st, &late, &l), Some(Reason::FellBackToEasy));
    assert_eq!(step(&mut st, &late, &l), Some(Reason::FellBackToEasy));
    assert_eq!((st.rung, st.threads), (Rung::Easy, 1));
}

#[test]
fn under_easy_late_passes_take_one_thread_and_on_time_passes_give_it_back() {
    let (late, on_time) = ((true, false), (false, false));
    let fold = |k: &mut KeptPreset, (l, d): (bool, bool)| k.pass(l, d, true);
    let mut k = KeptPreset::new(JtdxPreset::Easy);
    assert_eq!(fold(&mut k, on_time), None, "the first pass");
    assert_eq!(
        fold(&mut k, late),
        None,
        "one late pass of four steps nothing"
    );
    assert_eq!(fold(&mut k, late), Some(KeptChange::SteppedDown));
    assert_eq!((k.preset(), k.fewer_threads()), (JtdxPreset::Easy, true));
    for _ in 0..8 {
        assert_eq!(fold(&mut k, late), None, "one thread fewer is the floor");
    }
    // The same hysteresis as a preset: 40 on time in a row give the thread back.
    for n in 0..39 {
        assert_eq!(fold(&mut k, on_time), None, "on-time pass {n}");
    }
    assert_eq!(fold(&mut k, on_time), Some(KeptChange::TriedAgain));
    assert_eq!((k.preset(), k.fewer_threads()), (JtdxPreset::Easy, false));
    // Taken again within 40 passes: twice as many are asked for.
    assert_eq!(fold(&mut k, late), None);
    assert_eq!(fold(&mut k, late), Some(KeptChange::SteppedDown));
    assert!(k.fewer_threads());
    for _ in 0..79 {
        assert_eq!(fold(&mut k, on_time), None);
    }
    assert_eq!(fold(&mut k, on_time), Some(KeptChange::TriedAgain));
    assert!(!k.fewer_threads());
    // A dropped period takes it at once, as it steps a preset.
    assert_eq!(k.pass(true, true, true), Some(KeptChange::SteppedDown));
    assert!(k.fewer_threads());
    // A band change keeps it, as it keeps a stepped-down preset.
    k.context_changed();
    assert!(k.fewer_threads());
}

#[test]
fn under_easy_on_one_thread_late_passes_step_nothing() {
    let mut k = KeptPreset::new(JtdxPreset::Easy);
    k.pass(false, false, false);
    for _ in 0..8 {
        assert_eq!(k.pass(true, false, false), None, "never under one thread");
    }
    assert_eq!(k.pass(true, true, false), None);
    assert!(!k.fewer_threads());
}

#[test]
fn from_keen_the_thread_step_comes_after_easy_and_the_retry_restores_keen_whole() {
    let mut k = KeptPreset::new(JtdxPreset::Keen);
    k.pass(false, false, true);
    for _ in 0..2 {
        k.pass(true, false, true);
    }
    assert_eq!((k.preset(), k.fewer_threads()), (JtdxPreset::Easy, false));
    for _ in 0..2 {
        k.pass(true, false, true);
    }
    assert_eq!((k.preset(), k.fewer_threads()), (JtdxPreset::Easy, true));
    for _ in 0..39 {
        assert_eq!(k.pass(false, false, true), None);
    }
    assert_eq!(k.pass(false, false, true), Some(KeptChange::TriedAgain));
    assert_eq!((k.preset(), k.fewer_threads()), (JtdxPreset::Keen, false));
}
