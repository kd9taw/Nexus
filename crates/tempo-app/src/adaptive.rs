//! Adaptive decoding's controller: how deep the JTDX-style FT8 decoder goes and on how many
//! threads, decided again after every full pass from how that pass went. Pure: no clock, no I/O,
//! no globals.
//!
//! **Wired so far** (the engine's `adaptive` field): only under the preset the operator chose. The
//! passes run on [`KeptPreset`], not on the ladder below: the chosen preset, Custom included, is
//! kept, and left only for passes that run far past a reply's moment (#583). Under Easy, Keen or
//! Ludicrous the ladder decides one thing there: how deep a pass the key waits behind may run. It
//! starts on the chosen preset as its ceiling ([`Limits::chosen_ceiling`]), comes down one preset
//! for a pass past the budget, and goes back up once passes are on time again. Its only inputs are
//! each pass's time and threads: the screen, the free cores, the window drag and [`plan`]'s own
//! deferred-path rule are not wired. The operator switch that lets it climb past the chosen
//! preset, off by default, is a later step.
//!
//! # What it decides
//!
//! One **rung** on a ladder from Light to Ludicrous ([`Rung`]), and a **thread count**, for the
//! next pass. The rungs are the knobs a preset already sets ([`Rung::knobs`]); the top rung is
//! the Ludicrous preset exactly, SWL included, with the thread count chosen here instead of fixed
//! at 12. FT4 has a ladder of its own on its own pass times ([`Ft4State`]): it never follows FT8.
//!
//! # The two calls
//!
//! - [`plan`], just before a pass: the rung and threads it runs on. It applies what must hold for
//!   that pass alone, without changing the settled state: the free-core cap (never more threads
//!   than cores really free, less one), half the threads when the operator moved or resized a
//!   window in the 5 s before it, and Easy depth on a pass dispatched at the period boundary (the
//!   "deferred" path, where the key waits behind the pass). The deferred-path rule is a proposal
//!   awaiting the maintainer's sign-off, and it lives behind the same off switch as everything
//!   here.
//! - [`step`], once per completed full pass: the settled rung and threads for the passes after
//!   it, and the reason when either changed ([`Reason`]).
//!
//! # The rules, in priority order (one change per pass)
//!
//! 1. **Deadline first.** A pass in the last quarter of its budget (Tight) steps down at once; a
//!    pass that ran past it (or was stopped at it) steps down two; a skipped last cycle changes
//!    neither. What is shed depends on why: a starved machine (low efficiency, or the kept-free
//!    cores not free) sheds a thread, a big band sheds a rung. At Easy a machine that is not
//!    starved first gets threads, up to the base budget, while adding is allowed and the screen
//!    is not straining. Ludicrous steps to Keen on the base
//!    budget, except that one Tight pass per entry, with the screen clear and the machine not
//!    starved, takes one more thread under the room budget instead (SWL stays on); the next Tight
//!    pass leaves. A rung whose last cycle is gated out in more than half of its last 8 passes
//!    counts as Tight.
//! 2. **The screen.** A stuttering pass halves the threads, keeps one more core free for the
//!    session (the learned reserve, which decays after 240 clear passes), closes Ludicrous for 80
//!    passes and forbids adding threads for 40. A strained pass sheds one thread and forbids adding
//!    for 20; for 40, doubling to 320, when it came right after a thread was added. When the
//!    stutter fell in the last cycle and halving would make the pass Tight, the cycle gate is
//!    pulled in by 15 % of the budget instead and one thread is shed.
//! 3. **Free cores during the pass.** If the fewest free cores in the last fifth of the pass were
//!    under the number meant to stay free in 2 of the last 4 passes on this thread count, one
//!    thread fewer.
//! 4. **Share.** Never more threads than this window's share of the machine-wide budget.
//! 5. **Step up**, only when the last 4 passes were all in the first 45 % of the budget (2 if all
//!    were under 30 %), the screen was not strained, the next rung is not on hold, and the
//!    predicted time there, `max(last 4) × cost ratio × 1.25`, rescaled from the threads those
//!    passes ran on, is within 70 % of the budget. Depth first.
//! 6. **Threads buy time.** A pass that holds (4 passes at most Comfortable, the screen not
//!    strained) but is not Spare enough to step up takes one more thread, one at a time, when the
//!    next rung would fit on the most this window may use; at Keen only toward a Ludicrous that
//!    can be reached (the screen seen clear, free cores known). Without it a fast computer that
//!    starts at Easy on one thread would hold there, Comfortable, for ever.
//! 7. **Ludicrous** is entered from Keen after 8 Spare passes, the last 20 passes all seen clear
//!    (a hidden window is never clear), free cores known, and the prediction fitting on the room
//!    budget's threads, never fewer than Keen ran on. Inside it, threads are added one per 4 clear
//!    passes until one more does not shorten the pass by 5 %.
//! 8. **Thrift.** At Keen or Ludicrous with nothing further to climb, 16 passes in the first 45 %
//!    try one thread fewer, and keep it unless the next pass is Tight; a kept thrift is not added
//!    back.
//! 9. **Never below Easy**, unless Easy itself on the most threads it could have had (its base
//!    budget, or what the screen or a hold on adding allowed) was Tight or worse in 2 of the last
//!    4 passes, and Light on one thread is predicted faster than that Easy pass: then Light.
//!    Light steps back up to Easy once 4 passes have held (at most Comfortable), or at once
//!    after a Tight or cut-short Light pass when Easy is predicted faster than Light's worst, on
//!    the fewest threads of Easy's base budget that keep Easy predicted Comfortable. The first
//!    try uses the table's ratio; the Easy passes after it teach this session how much dearer
//!    Easy really is, from the fastest pass of the visit (bounded to half and twice the table),
//!    and every later try uses that as measured (the worst of 4 Light passes is the margin). The
//!    screen counts only when Easy would add cores; a thread count that strained it right after
//!    being added is held for 20 passes, doubling each time it strains again and winding down a
//!    step with each clean add, and a step up onto it that strains goes straight back to Light.
//!    An always-stuttering screen still lets Light return to Easy on one thread, which adds no
//!    cores.
//!
//! **The deepest rung allowed** ([`Limits::max_rung`]) caps everything: a plan never runs deeper,
//! nothing steps or adds toward a rung above it, and lowering it under the settled rung clamps at
//! once, with no hold and no reason.
//!
//! **Hysteresis.** Down in one pass, up in four (eight into Ludicrous). A rung left within 8 passes
//! of entering it is held for 20 passes, then 40, 80, capped at 160 (Ludicrous starts at 40).
//! Steps up need the first 45 %, steps down the last 25 %: a rung that held cannot be entered and
//! left at once. FT4's ladder has the same holds. The rung a session started on holds nothing
//! when it is left, neither the 8-pass hold nor Ludicrous's 40; a rung climbed back to holds as
//! above. That is about the holds only: a stuttering pass still closes Ludicrous for 80 passes
//! (the screen, 2. above), so leaving Ludicrous after a stutter closes it even when the session
//! started on it.
//!
//! **Failing safe.** Three passes in a row past the deadline above Easy, or a broken invariant
//! (no threads, more than one on Light), falls back to Easy on one thread and holds there 40
//! passes. The first pass after a start or a band, mode or radio change is not counted when it
//! is past the deadline (a cold decoder, or a capture the change cut in two), so the three are
//! counted from the pass after it; on time, it is counted as any other. A ceiling lowered under
//! the threads in use is not a fault: they are clamped to it. On a box that always stutters,
//! nothing is reported once nothing is left to change, and the learned reserve stops at one core
//! under the count.
//!
//! # Not yet (later steps)
//!
//! - Band busyness (the early pass's decode count): not an input yet, so a step up is not blocked
//!   by a band that just filled, and Ludicrous's one extra Tight thread stands in for "the band
//!   filled" with "the machine is not starved and the screen is clear".
//! - The cost ratios are a pinned table; only Light to Easy is refined by what the step did.
//! - "This computer is busy with something else" is not recorded after 4 capped passes; the cap
//!   itself applies every pass (`plan`).
//! - Adding a thread because cycle 1 does not finish before the period boundary needs the cycle
//!   marks of the stop-at-deadline step.
//!
//! # For the step that wires it
//!
//! Call [`AdaptiveState::context_changed`] on a band, mode or radio change **and when the operator
//! touches the preset**; [`AdaptiveState::clock_jumped`] on resume or a clock jump. Feed only
//! JTDX-style FT8 full passes to [`step`] (the standard decoder's job includes its rescue pass).

use std::collections::{BTreeMap, VecDeque};

use crate::settings::{JtdxCustom, JtdxPreset};

/// The depth ladder, lightest first.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Rung {
    /// 1 cycle, sensitivity 1, one thread: only when Easy itself cannot finish.
    Light,
    /// The Easy preset's knobs: 2 cycles, sensitivity 2. Every session starts here, on 1 thread.
    Easy,
    /// 3 cycles, sensitivity 2.
    Deeper,
    /// The Keen preset's knobs: 3 cycles, sensitivity 3 (WSJT-X's own defaults).
    Keen,
    /// The Ludicrous preset's knobs: Keen with JTDX's SWL mode, on the room budget's threads.
    Ludicrous,
}

impl Rung {
    pub const ALL: [Rung; 5] = [
        Rung::Light,
        Rung::Easy,
        Rung::Deeper,
        Rung::Keen,
        Rung::Ludicrous,
    ];

    fn idx(self) -> usize {
        self as usize
    }
    fn up(self) -> Option<Rung> {
        Rung::ALL.get(self.idx() + 1).copied()
    }
    fn down(self) -> Option<Rung> {
        self.idx().checked_sub(1).map(|i| Rung::ALL[i])
    }

    /// The decoder's knobs at this rung on `threads` threads: a preset's, exactly, with the thread
    /// count in place of its own.
    pub fn knobs(self, threads: u32) -> JtdxCustom {
        let preset = |p: JtdxPreset| p.knobs(&JtdxCustom::default());
        let k = match self {
            Rung::Light => JtdxCustom {
                cycles: 1,
                sensitivity: 1,
                ..preset(JtdxPreset::Keen)
            },
            Rung::Easy => preset(JtdxPreset::Easy),
            Rung::Deeper => JtdxCustom {
                sensitivity: 2,
                ..preset(JtdxPreset::Keen)
            },
            Rung::Keen => preset(JtdxPreset::Keen),
            Rung::Ludicrous => preset(JtdxPreset::Ludicrous),
        };
        JtdxCustom {
            threads: threads.clamp(1, 12) as u8,
            ..k
        }
    }

    /// How much longer a pass at the next rung up takes than at this one, on the same threads.
    /// Placeholders until the bench gate measures them (Keen to Ludicrous is the one measured
    /// number: about a third, from SWL); a test pins this table.
    pub fn cost_up(self) -> f64 {
        match self {
            Rung::Light => 1.6,
            Rung::Easy => 1.5,
            Rung::Deeper => 1.3,
            Rung::Keen => 1.35,
            Rung::Ludicrous => 1.0,
        }
    }
}

/// The operator's "cores kept free for the screen".
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum CoresFree {
    /// 1 up to 8 cores, 2 above: the least Nexus ever leaves.
    #[default]
    Automatic,
    Two,
    Four,
    Half,
}

/// The automatic thread count for `cores` logical cores: WSJT-X's (ft8var's table: two fewer up
/// to 8, three fewer up to 15, 12 from 16) above 4, and on 4 or fewer two fewer, never under one,
/// where the table takes one fewer. Nexus decodes in the window's own process at normal priority,
/// so on a 4-thread computer the table's 3 left the window one thread and it starved; the decoder
/// resolves its own automatic count the same way (`ft8::leave_a_core`).
pub fn auto_threads(cores: u32) -> u32 {
    match cores {
        0..=3 => 1,
        4 => 2,
        5..=8 => cores - 2,
        9..=15 => cores - 3,
        _ => 12,
    }
}

/// The machine-wide numbers for one window, before its share is taken.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Budgets {
    /// Cores never used by the decoder: the operator's choice plus the learned reserve.
    pub kept_free: u32,
    /// The most any pass may use: the cores less those kept free, never under one.
    pub ceiling: u32,
    /// In force on Light to Keen: no more than one WSJT-X would use, and under the ceiling.
    pub base: u32,
    /// In force on Ludicrous: the ceiling, at most ft8var's 12.
    pub room: u32,
}

/// The budgets on `cores` logical cores (0 is read as 1).
pub fn budgets(cores: u32, choice: CoresFree, learned_reserve: u32) -> Budgets {
    let cores = cores.max(1);
    let chosen = match choice {
        CoresFree::Automatic => {
            if cores <= 8 {
                1
            } else {
                2
            }
        }
        CoresFree::Two => 2,
        CoresFree::Four => 4,
        CoresFree::Half => cores / 2,
    };
    let kept_free = chosen.saturating_add(learned_reserve);
    let ceiling = cores.saturating_sub(kept_free).max(1);
    Budgets {
        kept_free,
        ceiling,
        base: auto_threads(cores).min(ceiling),
        room: ceiling.min(12),
    }
}

/// The most threads the free cores allow: one fewer than are really free, never under one.
/// `None` when free cores are unknown (no cap from them).
pub fn free_cap(free_cores: Option<f64>) -> Option<u32> {
    let f = free_cores.filter(|f| f.is_finite())?;
    Some((f.max(0.0).floor() as u32).saturating_sub(1).max(1))
}

/// One window's claim on the machine, as the fleet status reports it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Claim {
    pub radio_id: u32,
    /// On Adaptive (shares the pool) or a manual preset (keeps what the operator set).
    pub adaptive: bool,
    /// A manual window's threads.
    pub threads: u32,
    /// Runs another heavy decoder (AI CW, FreeDV, JS8 multi-speed): one thread from the pool.
    pub heavy: bool,
    /// In a QSO: gets a spare thread first.
    pub in_qso: bool,
}

/// What the other Nexus windows are decoding. Every window computes the shares itself, from the
/// same snapshot, with [`shares`].
pub trait FleetView {
    /// Every live window's claim, this one included.
    fn decode_claims(&self) -> Vec<Claim>;
}

/// No fleet status: this window alone.
pub struct Solo {
    pub radio_id: u32,
}

impl FleetView for Solo {
    fn decode_claims(&self) -> Vec<Claim> {
        vec![Claim {
            radio_id: self.radio_id,
            adaptive: true,
            threads: 0,
            heavy: false,
            in_qso: false,
        }]
    }
}

/// Each adaptive window's threads out of `budget`: manual windows keep what they set, a heavy
/// decoder takes one, the rest is shared equally with at least one each; spare threads go first to
/// windows in a QSO, then to the lowest radio ids. The same for every window that computes it, in
/// any order the claims arrive.
pub fn shares(budget: u32, claims: &[Claim]) -> BTreeMap<u32, u32> {
    let mut adaptive: Vec<&Claim> = claims.iter().filter(|c| c.adaptive).collect();
    if adaptive.is_empty() {
        return BTreeMap::new();
    }
    adaptive.sort_by_key(|c| (!c.in_qso, c.radio_id));
    let manual: u32 = claims
        .iter()
        .filter(|c| !c.adaptive)
        .map(|c| c.threads)
        .sum();
    let heavy = claims.iter().filter(|c| c.heavy).count() as u32;
    let n = adaptive.len() as u32;
    let pool = budget.saturating_sub(manual).saturating_sub(heavy).max(n);
    let (each, mut spare) = (pool / n, pool % n);
    adaptive
        .into_iter()
        .map(|c| {
            let extra = u32::from(spare > 0);
            spare -= extra;
            (c.radio_id, each + extra)
        })
        .collect()
}

/// The screen during a pass, from its probes' peak against the baseline.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Screen {
    Clear,
    Strained,
    Stuttering,
    #[default]
    Unknown,
}

/// Where a pass's time fell against its budget.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Zone {
    /// Up to 45 % of the budget: eligible to step up.
    Spare,
    /// Up to 75 %: hold.
    Comfortable,
    /// Up to 100 %: step down one, now.
    Tight,
    /// Past the budget, or stopped at it: step down two, now.
    CutShort,
}

/// The zone of `fraction` (time over budget).
pub fn zone(fraction: f64) -> Zone {
    if !fraction.is_finite() || fraction > 1.0 {
        Zone::CutShort
    } else if fraction > 0.75 {
        Zone::Tight
    } else if fraction > 0.45 {
        Zone::Comfortable
    } else {
        Zone::Spare
    }
}

/// What one completed full pass reports. No averages: the screen class is from the pass's peak.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Observation {
    /// What the pass ran.
    pub rung: Option<Rung>,
    pub threads: u32,
    /// Its wall time, and its budget: from its start to the deadline moment on the slot clock.
    pub took_ms: f64,
    pub budget_ms: f64,
    /// Dispatched at the period boundary, the key waiting behind it: not counted.
    pub deferred: bool,
    /// Stopped at the deadline.
    pub stopped: bool,
    /// Its last cycle was gated out.
    pub cycle_skipped: bool,
    pub screen: Screen,
    /// The strained or stuttering samples all fell in the last cycle (`None` without cycle marks).
    pub peak_in_last_cycle: Option<bool>,
    /// Free cores before the pass (other programs' load) and the fewest in its last fifth.
    pub free_before: Option<f64>,
    pub free_tail_min: Option<f64>,
    /// Process CPU over the pass / (wall × threads): low means threads were starved.
    pub efficiency: Option<f64>,
}

/// What the controller is told about the machine for a step.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Limits {
    pub cores: u32,
    pub cores_free: CoresFree,
    /// This window's share of the budget in force, from [`shares`]; `None` alone.
    pub share: Option<u32>,
    /// The deepest rung allowed. Ludicrous allows them all; the step that wires the controller
    /// passes Easy until the decoder can be stopped at its deadline.
    pub max_rung: Rung,
    /// `max_rung` is the preset the operator chose, run as it always ran, and the controller only
    /// takes the decoder down from it and back ([`crate::engine`]'s first wiring, before the
    /// decoder can be stopped at its deadline). Then:
    /// - the ladder is the presets alone (Easy, Keen, Ludicrous): Light and Deeper are skipped,
    ///   every step down is one preset, and Easy is the floor;
    /// - only a pass past the budget steps the depth down: a pass inside it was on time, and
    ///   must not cost the operator's preset for the session (a Tight pass still takes or
    ///   gives threads);
    /// - going back to a chosen Ludicrous needs no screen or free-core evidence, which it ran
    ///   without before the step: a screen seen strained or stuttering still keeps it closed;
    /// - Spare passes never take a thread off (no thrift): each preset keeps the threads it
    ///   starts on, as it ran before.
    pub chosen_ceiling: bool,
}

impl Limits {
    /// A rung the controller may settle on.
    fn on_ladder(&self, r: Rung) -> bool {
        !self.chosen_ceiling || matches!(r, Rung::Easy | Rung::Keen | Rung::Ludicrous)
    }

    /// The next rung up on the ladder.
    fn up_from(&self, r: Rung) -> Option<Rung> {
        let mut n = r.up()?;
        while !self.on_ladder(n) {
            n = n.up()?;
        }
        Some(n)
    }

    /// The next rung down on the ladder.
    fn down_from(&self, r: Rung) -> Option<Rung> {
        let mut n = r.down()?;
        while !self.on_ladder(n) {
            n = n.down()?;
        }
        Some(n)
    }

    /// How much longer a pass at `to` takes than at `from` (below it), on the same threads: the
    /// table's ratios over every rung between.
    fn cost_between(&self, from: Rung, to: Rung) -> f64 {
        Rung::ALL[from.idx()..to.idx()]
            .iter()
            .map(|r| r.cost_up())
            .product()
    }
}

/// Why the settled rung or threads changed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reason {
    Started,
    WentDeeper,
    AddedCores,
    WentLudicrous,
    NearDeadline,
    CutShort,
    MachineBusy,
    ScreenStrained,
    ScreenStuttered,
    SharedWithWindows,
    Thrift,
    AtFloor,
    FellBackToEasy,
}

/// One recorded change, for "Why?".
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Change {
    pub pass: u64,
    pub reason: Reason,
    pub rung: Rung,
    pub threads: u32,
}

#[derive(Debug, Clone, Copy, PartialEq)]
struct Past {
    rung: Rung,
    threads: u32,
    took_ms: f64,
    fraction: f64,
    zone: Zone,
    screen: Screen,
    tail_short: bool,
    skipped: bool,
    /// Free cores before the pass were known.
    free_known: bool,
    /// The pass ran on the most threads it could have had at its rung: the cap, or whatever the
    /// screen or a hold on adding allowed.
    at_most: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
struct Hold {
    until: u64,
    backoff: u32,
}

/// The controller's state between passes. Per session; nothing is persisted.
#[derive(Debug, Clone, PartialEq)]
pub struct AdaptiveState {
    pub rung: Rung,
    pub threads: u32,
    /// Cores kept free on top of the operator's choice, one per stutter seen.
    pub learned_reserve: u32,
    /// The cycle gate's pull-in, as a fraction of the budget (0 = at its normal 75 %).
    pub gate_pull: f64,
    /// Counted passes so far.
    pub pass: u64,
    recent: VecDeque<Past>,
    holds: [Hold; 5],
    entered_at: u64,
    no_add_until: u64,
    ludicrous_closed_until: u64,
    fallback_until: u64,
    /// A Tight pass at Ludicrous has taken its one extra thread since Ludicrous was entered.
    d4_tight_used: bool,
    /// When a thread was last added, and how long adding is held off after one that strained the
    /// screen (doubling each time, up to 320 passes).
    last_added_at: Option<u64>,
    add_backoff: u64,
    /// How much dearer Easy is than Light on this computer and band, learned from the first Easy
    /// pass after a step up from Light (bounded to half and twice the table's ratio).
    pub light_easy_ratio: Option<f64>,
    /// Light's worst time on one thread when it last stepped up, until Easy's first pass is seen.
    light_before_easy: Option<f64>,
    /// The lowest ratio seen so far in this Easy visit.
    light_visit_best: Option<f64>,
    /// A hold on Light stepping up to Easy on this many threads or more: set when that many
    /// strained the screen right after being added, for 20 passes doubling with each such strain
    /// (a hold, not a ban, so a one-off strain does not keep the box at Light all session).
    strained_at: Option<StrainHold>,
    strain_backoff: u32,
    /// A step up from Light onto more than one thread is on trial until this pass.
    light_trial_until: u64,
    since_reserve_change: u32,
    since_gate_change: u32,
    /// Ludicrous: the last thread added and the time before it, to see the curve flatten.
    last_add: Option<f64>,
    flattened: bool,
    /// Thrift: the threads before it, to restore if the next pass is Tight.
    thrift_from: Option<u32>,
    /// The next counted pass is the first since a start or a band, mode or radio change: past the
    /// deadline, it is not counted (#583). That pass is often slow for reasons that pass with it:
    /// the decoder's threads and plans made for the first time, or the capture the change cut in
    /// two, with the retune in it.
    grace: bool,
    /// The rung is still the one the session started on: leaving it holds nothing (#583).
    on_start_rung: bool,
    pub changes: VecDeque<Change>,
}

impl Default for AdaptiveState {
    /// Every session starts at Easy on one thread: today's default, bit for bit.
    fn default() -> Self {
        let mut changes = VecDeque::new();
        changes.push_back(Change {
            pass: 0,
            reason: Reason::Started,
            rung: Rung::Easy,
            threads: 1,
        });
        Self {
            rung: Rung::Easy,
            threads: 1,
            learned_reserve: 0,
            gate_pull: 0.0,
            pass: 0,
            recent: VecDeque::new(),
            holds: [Hold::default(); 5],
            entered_at: 0,
            no_add_until: 0,
            ludicrous_closed_until: 0,
            fallback_until: 0,
            d4_tight_used: false,
            last_added_at: None,
            add_backoff: 20,
            light_easy_ratio: None,
            light_before_easy: None,
            light_visit_best: None,
            strained_at: None,
            strain_backoff: 0,
            light_trial_until: 0,
            since_reserve_change: 0,
            since_gate_change: 0,
            last_add: None,
            flattened: false,
            thrift_from: None,
            grace: false,
            on_start_rung: false,
            changes,
        }
    }
}

/// How many recent passes are kept.
const RECENT: usize = 20;

impl AdaptiveState {
    /// A session that starts on the deepest rung allowed, on the most threads this window may
    /// use there, instead of Easy on one: the operator's chosen preset as it runs today
    /// ([`Limits::chosen_ceiling`]).
    pub fn starting_on(limits: &Limits) -> Self {
        let rung = limits.max_rung;
        let threads = cap(rung, limits, &Self::default());
        let mut st = Self {
            rung,
            threads,
            grace: true,
            on_start_rung: true,
            ..Self::default()
        };
        st.changes.clear();
        st.changes.push_back(Change {
            pass: 0,
            reason: Reason::Started,
            rung,
            threads,
        });
        st
    }

    /// A band, mode or radio change: the machine did not change, so the rung stays; the holds and
    /// the pass counts start over, and the first pass after it has the grace a start has.
    pub fn context_changed(&mut self) {
        self.grace = true;
        self.recent.clear();
        self.holds = [Hold::default(); 5];
        self.thrift_from = None;
        self.last_add = None;
        self.flattened = false;
        self.add_backoff = 20;
        self.last_added_at = None;
        self.strain_backoff = 0;
        self.strained_at = None;
    }

    /// Sleep and resume, or a clock jump: back to the start.
    pub fn clock_jumped(&mut self) {
        *self = Self::default();
    }

    fn on_hold(&self, r: Rung) -> bool {
        self.pass < self.holds[r.idx()].until
    }

    fn record(&mut self, reason: Reason) {
        if self.changes.len() == 5 {
            self.changes.pop_front();
        }
        self.changes.push_back(Change {
            pass: self.pass,
            reason,
            rung: self.rung,
            threads: self.threads,
        });
    }

    /// Leave the current rung for `to`; a rung left within 8 passes of entering it is held, with
    /// backoff. The rung the session started on is not: it was chosen, not climbed to, so leaving
    /// it says nothing about a bounce, and coming back to it takes the ordinary run of on-time
    /// passes (#583).
    fn step_down_to(&mut self, to: Rung) {
        let from = self.rung;
        let held = to < from && !self.on_start_rung;
        if held && self.pass.saturating_sub(self.entered_at) <= 8 {
            let h = &mut self.holds[from.idx()];
            let first = if from == Rung::Ludicrous { 40 } else { 20 };
            let len = (first << h.backoff.min(3)).min(160);
            h.until = self.pass + len;
            h.backoff = h.backoff.saturating_add(1);
        } else if held && from == Rung::Ludicrous {
            // Ludicrous is sticky both ways: any forced exit holds it at least 40 passes.
            let h = &mut self.holds[from.idx()];
            h.until = h.until.max(self.pass + 40);
        }
        self.enter(to);
    }

    fn enter(&mut self, to: Rung) {
        if to != self.rung {
            if self.rung == Rung::Easy {
                // The visit that teaches the Light-to-Easy ratio ends when Easy is left.
                self.light_before_easy = None;
                self.light_visit_best = None;
            }
            self.rung = to;
            self.on_start_rung = false;
            self.entered_at = self.pass;
            self.last_add = None;
            self.flattened = false;
            self.thrift_from = None;
            self.d4_tight_used = false;
        }
    }

    /// One more thread, remembered so a strain right after it backs adding off.
    fn add_thread(&mut self) {
        self.threads += 1;
        self.last_added_at = Some(self.pass);
    }

    /// The last 20 counted passes were all seen clear (a hidden window is not).
    fn clear_for_20(&self) -> bool {
        self.recent.len() >= 20 && self.last(20).all(|p| p.screen == Screen::Clear)
    }

    fn last(&self, n: usize) -> impl Iterator<Item = &Past> {
        self.recent.iter().rev().take(n)
    }
}

/// How many of a preset's last passes are looked at, and how many of them late step it down.
const KEPT_WINDOW: usize = 4;
const KEPT_LATE: usize = 2;

/// The passes on time after which the chosen preset is tried again: the first time, and at most.
const KEPT_RETRY: u32 = 40;
const KEPT_RETRY_MAX: u32 = 160;

/// What a pass changed in a [`KeptPreset`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeptChange {
    /// Down one preset, or on Easy one thread fewer: late passes, or a dropped period.
    SteppedDown,
    /// Back on the chosen preset.
    TriedAgain,
}

/// The preset the operator chose, kept (#583). It is left, one preset down at a time to Easy
/// ([`JtdxPreset::step_down`]: Custom goes straight there), only when 2 of the last 4 passes on the preset running were late, or
/// when one ran so long that the next period was dropped. Under Easy there is one step more, by
/// the same rule: Easy on one thread fewer ([`Self::fewer_threads`]), when the caller says Easy
/// has a thread to give; that is the floor. After 40 passes on time in a row the chosen preset
/// itself runs again, on its own threads; each time it is left again within 40 passes of that,
/// twice as many are asked for, up to 160. What is late is the caller's to say
/// ([`crate::engine::JTDX_STEP_DOWN_LIMIT`]).
///
/// The first pass after a start or a band, mode or radio change is not counted when it is late.
/// Such a change also starts the counts over, and keeps the preset (and its threads) running.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KeptPreset {
    chosen: JtdxPreset,
    preset: JtdxPreset,
    /// Easy runs on one thread fewer than its own: the step under Easy.
    fewer_threads: bool,
    grace: bool,
    /// Whether each of the last passes on this preset was late.
    recent: VecDeque<bool>,
    /// The passes on time in a row on a preset stepped down to.
    on_time: u32,
    retry_after: u32,
    /// The passes since the chosen preset was tried again, until it has held.
    since_retry: Option<u32>,
}

impl KeptPreset {
    pub fn new(chosen: JtdxPreset) -> Self {
        Self {
            chosen,
            preset: chosen,
            fewer_threads: false,
            grace: true,
            recent: VecDeque::new(),
            on_time: 0,
            retry_after: KEPT_RETRY,
            since_retry: None,
        }
    }

    /// The preset the next pass runs.
    pub fn preset(&self) -> JtdxPreset {
        self.preset
    }

    /// Whether the next pass runs on one thread fewer than its preset's own (Easy only).
    pub fn fewer_threads(&self) -> bool {
        self.fewer_threads
    }

    /// Whether the next pass is the first since a start or a change.
    pub fn first(&self) -> bool {
        self.grace
    }

    /// A band, mode or radio change.
    pub fn context_changed(&mut self) {
        *self = Self {
            preset: self.preset,
            fewer_threads: self.fewer_threads,
            ..Self::new(self.chosen)
        };
    }

    /// Fold one pass of the preset running: whether it was `late`, whether a period was
    /// `dropped` behind it, and whether Easy, on its own threads, has one to give (more than one).
    pub fn pass(&mut self, late: bool, dropped: bool, easy_can_shed: bool) -> Option<KeptChange> {
        let late = late || dropped;
        if std::mem::take(&mut self.grace) && late {
            return None;
        }
        if self.recent.len() == KEPT_WINDOW {
            self.recent.pop_front();
        }
        self.recent.push_back(late);
        let lates = self.recent.iter().filter(|l| **l).count();
        if dropped || lates >= KEPT_LATE {
            // Under Easy, one thread fewer; under that, nothing: Easy on one thread fewer is the floor.
            let to = self.preset.step_down();
            if to.is_some() || (easy_can_shed && !self.fewer_threads) {
                if self.running_chosen() && self.since_retry.take().is_some() {
                    self.retry_after = (self.retry_after * 2).min(KEPT_RETRY_MAX);
                }
                match to {
                    Some(to) => self.enter(to),
                    None => {
                        self.enter(self.preset);
                        self.fewer_threads = true;
                    }
                }
                return Some(KeptChange::SteppedDown);
            }
        }
        if self.running_chosen() {
            self.since_retry = self.since_retry.map(|n| n + 1);
            if self.since_retry.is_some_and(|n| n >= KEPT_RETRY) {
                self.since_retry = None;
                self.retry_after = KEPT_RETRY;
            }
            return None;
        }
        self.on_time = if late { 0 } else { self.on_time + 1 };
        if self.on_time >= self.retry_after {
            self.enter(self.chosen);
            self.since_retry = Some(0);
            return Some(KeptChange::TriedAgain);
        }
        None
    }

    /// The chosen preset runs, on its own threads.
    fn running_chosen(&self) -> bool {
        self.preset == self.chosen && !self.fewer_threads
    }

    fn enter(&mut self, to: JtdxPreset) {
        self.preset = to;
        self.fewer_threads = false;
        self.recent.clear();
        self.on_time = 0;
    }
}

/// A hold on stepping up from Light on `threads` threads or more, until pass `until`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct StrainHold {
    threads: u32,
    until: u64,
}

/// The threads a pass on a chosen preset's rung may use.
pub fn preset_threads(rung: Rung, limits: &Limits) -> u32 {
    cap(rung, limits, &AdaptiveState::default())
}

/// The threads the budget in force allows this window at `rung`.
fn cap(rung: Rung, limits: &Limits, state: &AdaptiveState) -> u32 {
    if rung == Rung::Light {
        return 1;
    }
    let b = budgets(limits.cores, limits.cores_free, state.learned_reserve);
    let in_force = if rung == Rung::Ludicrous && state.pass >= state.ludicrous_closed_until {
        b.room
    } else {
        b.base
    };
    in_force.min(limits.share.unwrap_or(u32::MAX)).max(1)
}

/// What one pass runs on (it changes nothing settled).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PassPlan {
    pub rung: Rung,
    pub threads: u32,
}

/// What is known just before a pass starts.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct PrePass {
    /// Free cores over the second before the pass.
    pub free_before: Option<f64>,
    /// A window of this program was moved or resized in the 5 s before it.
    pub window_handled: bool,
    /// Dispatched at the period boundary, the key waiting behind it.
    pub deferred: bool,
}

/// The rung and threads of the pass about to start: the settled ones, capped by the cores really
/// free, halved while the operator handles a window, and at most Easy on a deferred-path pass.
pub fn plan(state: &AdaptiveState, limits: &Limits, pre: &PrePass) -> PassPlan {
    let mut threads = state.threads.min(cap(state.rung, limits, state)).max(1);
    if let Some(c) = free_cap(pre.free_before) {
        threads = threads.min(c);
    }
    if pre.window_handled {
        threads = (threads / 2).max(1);
    }
    let rung = state.rung.min(limits.max_rung);
    let rung = if pre.deferred {
        rung.min(Rung::Easy)
    } else {
        rung
    };
    // A deferred pass runs at Easy on no more than Easy's own cap (the room budget is Ludicrous's).
    let threads = threads.min(cap(rung, limits, state)).max(1);
    PassPlan { rung, threads }
}

/// How long a pass on `from` threads would take on `to`: Amdahl's law with a fifth of the pass
/// serial (one thread: about 2.4 s for Keen, eight: about 0.8 s, on the 32-thread bench).
pub fn rescale(took: f64, from: u32, to: u32) -> f64 {
    const SERIAL: f64 = 0.2;
    let t = |n: u32| SERIAL + (1.0 - SERIAL) / f64::from(n.max(1));
    took * t(to) / t(from)
}

/// Fold one completed pass into the state and decide the next passes' rung and threads.
pub fn step(state: &mut AdaptiveState, obs: &Observation, limits: &Limits) -> Option<Reason> {
    if obs.deferred {
        return None; // the key waited on it: not counted either way
    }
    let budget = if obs.budget_ms.is_finite() && obs.budget_ms > 0.0 {
        obs.budget_ms
    } else {
        f64::NAN
    };
    let took = if obs.took_ms.is_finite() {
        obs.took_ms.max(0.0)
    } else {
        f64::INFINITY
    };
    let fraction = took / budget;
    let z = if obs.stopped {
        Zone::CutShort
    } else {
        zone(fraction)
    };
    // The first pass since a start or a change, past the deadline: not counted, as a deferred
    // pass is not. Its grace is used up either way; the next late pass counts as always, and the
    // fail-safe's three in a row are counted from there.
    if std::mem::take(&mut state.grace) && z == Zone::CutShort {
        return None;
    }
    state.pass += 1;
    let b = budgets(limits.cores, limits.cores_free, state.learned_reserve);
    let tail_short = obs
        .free_tail_min
        .is_some_and(|f| f < f64::from(b.kept_free));
    let ran_rung = obs.rung.unwrap_or(state.rung);
    if state.recent.len() == RECENT {
        state.recent.pop_front();
    }
    state.recent.push_back(Past {
        rung: ran_rung,
        threads: obs.threads.max(1),
        took_ms: took,
        fraction: if fraction.is_finite() { fraction } else { 2.0 },
        zone: z,
        screen: obs.screen,
        tail_short,
        skipped: obs.cycle_skipped,
        free_known: obs.free_before.is_some_and(f64::is_finite),
        at_most: !(state.pass >= state.no_add_until
            && !matches!(obs.screen, Screen::Strained | Screen::Stuttering)
            && obs.threads.max(1) < cap(ran_rung, limits, state)),
    });
    // Every Easy pass of a visit that began with a step up from Light: how much dearer Easy
    // really is, from the fastest of them (one spiked pass does not set it for the session).
    if let Some(light_ms) = state.light_before_easy {
        if ran_rung == Rung::Easy && took.is_finite() && light_ms > 0.0 {
            let table = Rung::Light.cost_up();
            let observed =
                (rescale(took, obs.threads.max(1), 1) / light_ms).clamp(0.5 * table, 2.0 * table);
            state.light_easy_ratio = Some(match state.light_visit_best {
                Some(best) => best.min(observed),
                None => observed,
            });
            state.light_visit_best = state.light_easy_ratio;
        }
    }
    // A thread added 5 passes ago that strained nothing: adding backs off less next time.
    if state
        .last_added_at
        .is_some_and(|a| state.pass.saturating_sub(a) == 5)
        && state
            .last(5)
            .all(|p| !matches!(p.screen, Screen::Strained | Screen::Stuttering))
    {
        state.add_backoff = (state.add_backoff / 2).max(20);
        state.strain_backoff = state.strain_backoff.saturating_sub(1);
    }
    // The learned reserve decays after an hour of clear FT8 passes; the gate eases back.
    if obs.screen == Screen::Clear {
        state.since_reserve_change += 1;
        state.since_gate_change += 1;
        if state.since_reserve_change >= 240 {
            state.learned_reserve = state.learned_reserve.saturating_sub(1);
            state.since_reserve_change = 0;
        }
        if state.gate_pull > 0.0 && state.since_gate_change >= 20 {
            state.gate_pull = (state.gate_pull - 0.05).max(0.0);
            state.since_gate_change = 0;
        }
    }
    let reason = decide(state, obs, limits, z, took, budget);
    if let Some(r) = reason {
        state.record(r);
    }
    reason
}

fn decide(
    st: &mut AdaptiveState,
    obs: &Observation,
    limits: &Limits,
    z: Zone,
    took: f64,
    budget: f64,
) -> Option<Reason> {
    // The invariants: at least one thread, one on Light. Broken, the controller does not trust
    // itself: Easy on one thread, held. A ceiling lowered under the threads in use (the operator
    // keeps more cores free, a learned reserve) is not a fault: the threads are clamped to it.
    if st.threads == 0 || (st.rung == Rung::Light && st.threads > 1) {
        return Some(fall_back(st));
    }
    let b = budgets(limits.cores, limits.cores_free, st.learned_reserve);
    st.threads = st.threads.min(b.ceiling);
    // A deepest rung lowered under the settled one clamps at once: not a step down, no hold.
    if st.rung > limits.max_rung {
        st.enter(limits.max_rung);
        st.threads = st.threads.min(cap(st.rung, limits, st));
    }
    let start = (st.rung, st.threads, st.learned_reserve);

    // Failing safe: three passes in a row past the deadline above Easy.
    let cut_streak = st
        .last(3)
        .filter(|p| p.zone == Zone::CutShort && p.rung > Rung::Easy)
        .count();
    if cut_streak == 3 {
        return Some(fall_back(st));
    }
    if st.pass < st.fallback_until {
        st.threads = 1;
        st.enter(Rung::Easy);
        return None;
    }

    // What ran: the thread count every prediction rescales from (a dragged pass ran on half).
    let ran = obs.threads.max(1);
    let busy =
        obs.efficiency.is_some_and(|e| e < 0.6) || st.recent.back().is_some_and(|p| p.tail_short);
    let can_add = st.pass >= st.no_add_until;

    // Thrift's trial is judged on the pass after it.
    if let Some(from) = st.thrift_from.take() {
        if z >= Zone::Tight {
            st.threads = from.min(cap(st.rung, limits, st));
            return Some(Reason::NearDeadline);
        }
        // Kept: the thread it took back was not needed, so none is added back.
        st.flattened = true;
    }

    // 1. Deadline first. A stopped pass is cut short and a Tight one Tight, skipped cycle or not;
    //    a rung whose last cycle was gated out in more than half of its last 8 passes is too deep
    //    for the conditions and counts as Tight.
    let since_entered =
        usize::try_from(st.pass.saturating_sub(st.entered_at)).unwrap_or(usize::MAX);
    let gated_often = st
        .last(8.min(since_entered))
        .filter(|p| p.skipped && p.rung == st.rung)
        .count()
        > 4;
    let z_down = if gated_often { z.max(Zone::Tight) } else { z };
    if z_down >= Zone::Tight {
        let reason = if z_down == Zone::CutShort {
            Reason::CutShort
        } else {
            Reason::NearDeadline
        };
        // Inside Ludicrous a single Tight pass, on a machine that is not starved and a screen that
        // is clear, takes one more thread under the room budget, leaving SWL on; once per entry.
        // The next Tight pass leaves Ludicrous.
        if st.rung == Rung::Ludicrous
            && z_down == Zone::Tight
            && !busy
            && obs.screen == Screen::Clear
            && !st.d4_tight_used
            && can_add
            && st.threads < cap(Rung::Ludicrous, limits, st)
        {
            st.d4_tight_used = true;
            st.add_thread();
            return Some(Reason::AddedCores);
        }
        if busy && st.threads > 1 {
            st.threads -= 1;
            return Some(Reason::MachineBusy);
        }
        // At Easy, a machine that is not starved gets threads up to the base budget before the
        // depth goes under Easy.
        // ... when adding is allowed and the screen is not straining.
        let easy_cap = cap(Rung::Easy, limits, st);
        if st.rung == Rung::Easy
            && !busy
            && can_add
            && !matches!(obs.screen, Screen::Strained | Screen::Stuttering)
            && st.threads < easy_cap
        {
            st.add_thread();
            return Some(Reason::AddedCores);
        }
        // Under the operator's chosen preset, a pass inside the budget was on time: it holds.
        if limits.chosen_ceiling && z_down < Zone::CutShort {
            return None;
        }
        let floor = floor_rung(st, limits);
        let steps = if z_down == Zone::CutShort && !limits.chosen_ceiling {
            2
        } else {
            1
        };
        let mut to = st.rung;
        for _ in 0..steps {
            to = limits.down_from(to).unwrap_or(to).max(floor);
        }
        // Easy to Light only when Light on one thread is predicted faster than this Easy pass: on
        // a box whose Easy runs on several threads, Light on one can be the slower of the two.
        if to == Rung::Light && st.rung == Rung::Easy {
            let ratio = st.light_easy_ratio.unwrap_or(Rung::Light.cost_up());
            if rescale(took, ran, 1) / ratio >= took {
                return None;
            }
        }
        if to < st.rung {
            st.step_down_to(to);
            st.threads = st.threads.min(cap(to, limits, st));
            return Some(if to < Rung::Easy {
                Reason::AtFloor
            } else {
                reason
            });
        }
        // At the floor: nothing left to shed. At Light, the step up below may still find Easy
        // faster than Light (a box Light leaves cut short).
        if st.rung == Rung::Light {
            return step_up(st, limits, budget);
        }
        return None;
    }

    // 2. The screen.
    match obs.screen {
        Screen::Stuttering => {
            let half = (st.threads / 2).max(1);
            let tail_case =
                obs.peak_in_last_cycle == Some(true) && rescale(took, ran, half) > 0.75 * budget;
            if tail_case {
                st.gate_pull = (st.gate_pull + 0.15).min(0.6);
                st.since_gate_change = 0;
                st.threads = st.threads.saturating_sub(1).max(1);
            } else {
                st.threads = half;
                st.learned_reserve = (st.learned_reserve + 1).min(limits.cores.max(1) - 1);
                st.since_reserve_change = 0;
                st.ludicrous_closed_until = st.pass + 80;
                st.no_add_until = st.pass + 40;
                if st.rung == Rung::Ludicrous {
                    st.step_down_to(Rung::Keen);
                } else if rescale(took, ran, half) > 0.7 * budget {
                    if let Some(d) = limits
                        .down_from(st.rung)
                        .filter(|d| *d >= floor_rung(st, limits))
                    {
                        st.step_down_to(d);
                    }
                }
            }
            st.threads = st.threads.min(cap(st.rung, limits, st)).max(1);
            if (st.rung, st.threads, st.learned_reserve) != start {
                return Some(Reason::ScreenStuttered);
            }
            // Nothing left to change on a box that always stutters: not news, and the rules below
            // still run, so Light can return to Easy on one thread (which adds no cores; every
            // other climb needs the screen clear).
        }
        Screen::Strained => {
            // A strain right after a thread was added backs adding off, doubling each time, so a
            // count that strains the screen is not tried again every 20 passes.
            let after_add = st
                .last_added_at
                .is_some_and(|a| st.pass.saturating_sub(a) <= 4);
            let hold = if after_add {
                st.add_backoff = (st.add_backoff * 2).min(320);
                // Doubling without the 160-pass cap Easy's hold has: capped, a count that strains
                // every time is tried again every few minutes, for ever.
                let len = 20u64 << st.strain_backoff.min(10);
                st.strain_backoff = st.strain_backoff.saturating_add(1);
                // The hold is on the count that strained: an older hold still running on fewer
                // threads keeps its own count.
                let threads = match st.strained_at {
                    Some(h) if st.pass < h.until => h.threads.min(ran),
                    _ => ran,
                };
                st.strained_at = Some(StrainHold {
                    threads,
                    until: st.pass + len,
                });
                st.add_backoff
            } else {
                20
            };
            st.no_add_until = st.no_add_until.max(st.pass + hold);
            // A step up from Light onto more threads that strained at once goes straight back to
            // Light: shedding to Easy on one thread would only be Tight and fall there next pass.
            if after_add && st.rung == Rung::Easy && st.pass <= st.light_trial_until {
                st.enter(Rung::Light);
                st.threads = 1;
                return Some(Reason::ScreenStrained);
            }
            if st.threads > 1 {
                st.threads -= 1;
                return Some(Reason::ScreenStrained);
            }
        }
        Screen::Clear | Screen::Unknown => {}
    }

    // 3. The cores meant to stay free must be seen to stay free: 2 of the last 4 passes on this
    //    thread count (a pass before the last change says nothing of this one).
    let short = st
        .recent
        .iter()
        .rev()
        .take_while(|p| p.threads == st.threads)
        .take(4)
        .filter(|p| p.tail_short)
        .count();
    if short >= 2 && st.threads > 1 {
        st.threads -= 1;
        return Some(Reason::MachineBusy);
    }

    // 4. Share (and a learned reserve or the operator's choice may have lowered the cap).
    let c = cap(st.rung, limits, st);
    if st.threads > c {
        st.threads = c;
        return Some(if limits.share.is_some() {
            Reason::SharedWithWindows
        } else {
            Reason::MachineBusy
        });
    }

    // 5-7. Up.
    step_up(st, limits, budget)
}

/// Easy, unless Easy itself on the most threads it could have had (its base budget, or what the
/// screen or a hold on adding allowed) was Tight or worse in 2 of the last 4 passes: then Light.
/// Always Easy under a chosen preset ([`Limits::chosen_ceiling`]).
fn floor_rung(st: &AdaptiveState, limits: &Limits) -> Rung {
    if limits.chosen_ceiling {
        return Rung::Easy;
    }
    let easy_bad = st
        .last(4)
        .filter(|p| p.rung == Rung::Easy && p.at_most && p.zone >= Zone::Tight)
        .count();
    if easy_bad >= 2 {
        Rung::Light
    } else {
        Rung::Easy
    }
}

fn fall_back(st: &mut AdaptiveState) -> Reason {
    st.threads = 1;
    st.enter(Rung::Easy);
    st.fallback_until = st.pass + 40;
    st.recent.clear();
    Reason::FellBackToEasy
}

fn step_up(st: &mut AdaptiveState, limits: &Limits, budget: f64) -> Option<Reason> {
    if !budget.is_finite() {
        return None;
    }
    // The passes counted for stepping up: those at the current rung and thread count.
    let same: Vec<Past> = st
        .recent
        .iter()
        .rev()
        .take_while(|p| p.rung == st.rung && p.threads == st.threads)
        .copied()
        .collect();
    let spare = |n: usize, under: f64| {
        same.len() >= n
            && same
                .iter()
                .take(n)
                .all(|p| p.zone == Zone::Spare && !p.skipped && p.fraction <= under)
    };
    let eligible = spare(4, 0.45) || spare(2, 0.30);
    // Unknown is clear for holding, but only Clear counts here for Ludicrous (below).
    let screen_ok = |n: usize| {
        same.iter()
            .take(n)
            .all(|p| matches!(p.screen, Screen::Clear | Screen::Unknown))
    };
    let worst = |n: usize| same.iter().take(n).map(|p| p.took_ms).fold(0.0, f64::max);
    let can_add = st.pass >= st.no_add_until;
    let c = cap(st.rung, limits, st);
    // The passes counted ran on the settled threads; predictions rescale from what they ran on.
    let ran = same.first().map_or(st.threads, |p| p.threads);

    match st.rung {
        Rung::Ludicrous => {
            // Threads toward the room budget, one per 4 clear Spare passes, until the curve
            // flattens (one more did not shorten the pass by 5 %). Never under a chosen preset,
            // which keeps the threads it runs on ([`thrift`]).
            if let Some(prev) = st.last_add.take().filter(|_| !limits.chosen_ceiling) {
                if let Some(now) = same.first().map(|p| p.took_ms) {
                    if now > prev * 0.95 {
                        st.flattened = true;
                        st.threads = st.threads.saturating_sub(1).max(1);
                        return Some(Reason::Thrift);
                    }
                }
            }
            if spare(4, 0.45)
                && screen_clear(&same, 4)
                && can_add
                && !st.flattened
                && st.threads < c
            {
                st.last_add = Some(worst(1));
                st.add_thread();
                return Some(Reason::AddedCores);
            }
            thrift(st, &same, limits)
        }
        Rung::Keen => {
            // Ludicrous: 8 Spare passes, the screen clear for 20, the prediction fitting on the
            // room budget's threads, and not on hold or closed.
            // Ludicrous needs the screen seen clear (a hidden window is not) and the cores free
            // known (unknown, D4 is not entered), and never runs on fewer threads than Keen did.
            // Back to a chosen Ludicrous: no screen seen strained or stuttering in the last 20,
            // with unknown counted as clear, as for every other rung ([`Limits::chosen_ceiling`]).
            let room = cap(Rung::Ludicrous, limits, st);
            let evidence = if limits.chosen_ceiling {
                st.last(20)
                    .all(|p| matches!(p.screen, Screen::Clear | Screen::Unknown))
            } else {
                st.clear_for_20() && same.first().is_some_and(|p| p.free_known)
            };
            let reachable = limits.max_rung >= Rung::Ludicrous
                && evidence
                && !st.on_hold(Rung::Ludicrous)
                && st.pass >= st.ludicrous_closed_until
                && room >= st.threads;
            let ok = reachable
                && spare(8, 0.45)
                && rescale(worst(8) * Rung::Keen.cost_up(), ran, room) * 1.25 <= 0.7 * budget;
            if ok {
                st.enter(Rung::Ludicrous);
                st.threads = room;
                return Some(Reason::WentLudicrous);
            }
            // Already Spare: Ludicrous brings its own threads (the room budget's), so only a
            // Keen that is not yet Spare takes one more toward it.
            // Only toward a Ludicrous that can be reached: on a hidden window or with free cores
            // unknown, threads added here would only be taken back by thrift, for ever.
            let evidence_soon = if limits.chosen_ceiling {
                screen_ok(4)
            } else {
                screen_clear(&same, 4) && same.first().is_some_and(|p| p.free_known)
            };
            let reachable_soon = limits.max_rung >= Rung::Ludicrous
                && evidence_soon
                && !st.on_hold(Rung::Ludicrous)
                && st.pass >= st.ludicrous_closed_until;
            if !spare(4, 0.45) && reachable_soon {
                if let Some(r) = add_toward(st, &same, c, Rung::Keen.cost_up(), budget, can_add) {
                    return Some(r);
                }
            }
            thrift(st, &same, limits)
        }
        Rung::Light => {
            // Light steps up to Easy on the threads Easy needs: predicted from Light on one
            // thread, rescaled to the fewest of Easy's base budget that keep Easy Comfortable
            // (Easy is the floor, so Comfortable is the target). The
            // prediction is the gate, not Spare: Light on one thread is rarely Spare on a slow
            // box, and must still find its way back once the spike that put it there has gone.
            // The screen matters only when Easy would add cores; Easy's hold bounds a bounce.
            let held = same.len() >= 4
                && same
                    .iter()
                    .take(4)
                    .all(|p| p.zone <= Zone::Comfortable && !p.skipped);
            if st.on_hold(Rung::Easy) || limits.max_rung < Rung::Easy {
                return None;
            }
            // The first try uses the table's ratio; every later one the ratio this session
            // measured, as it is: the prediction is already from the worst of the last 4 Light
            // passes, which covers the pass-to-pass noise, and any margin on top of a measured
            // ratio kept boxes at Light whose Easy fits at about 71 %.
            let ratio = match st.light_easy_ratio {
                Some(r) => r,
                None => Rung::Light.cost_up(),
            };
            let easy_cap = cap(Rung::Easy, limits, st);
            let light_ms = rescale(worst(4), ran, 1);
            // The fewest that keep Easy Comfortable; when none does, after a Tight or cut-short
            // Light pass, Easy's whole base budget if Easy there is still faster than Light.
            let need = (1..=easy_cap)
                .find(|&n| rescale(light_ms * ratio, 1, n) <= 0.75 * budget)
                .or_else(|| {
                    (same.first().is_some_and(|p| p.zone >= Zone::Tight)
                        && rescale(light_ms * ratio, 1, easy_cap) < worst(4))
                    .then_some(easy_cap)
                })?;
            // Not held, Light may still be left for an Easy predicted faster than Light's worst,
            // after a Tight or cut-short Light pass: the way out for a box already stuck there.
            let escape = same.first().is_some_and(|p| p.zone >= Zone::Tight)
                && rescale(light_ms * ratio, 1, need) < worst(4);
            if !held && !escape {
                return None;
            }
            // More than one thread adds cores: the screen must be clear for it, and not a count
            // that strained it before. It counts as an add, so a strain right after backs off.
            let strain_held = st
                .strained_at
                .is_some_and(|h| need >= h.threads && st.pass < h.until);
            if need > 1 && (!screen_ok(4) || strain_held) {
                return None;
            }
            st.light_before_easy = Some(light_ms);
            if need > 1 {
                st.last_added_at = Some(st.pass);
                st.light_trial_until = st.pass + 4;
            }
            st.enter(Rung::Easy);
            st.threads = need;
            Some(Reason::WentDeeper)
        }
        r => {
            let next = limits.up_from(r)?;
            if st.on_hold(next) || next > limits.max_rung {
                return None;
            }
            let cost = limits.cost_between(r, next);
            if eligible && screen_ok(if spare(4, 0.45) { 4 } else { 2 }) {
                let n = if spare(4, 0.45) { 4 } else { 2 };
                if worst(n) * cost * 1.25 <= 0.7 * budget {
                    st.enter(next);
                    st.threads = st.threads.min(cap(next, limits, st));
                    return Some(Reason::WentDeeper);
                }
            }
            add_toward(st, &same, c, cost, budget, can_add)
        }
    }
}

/// Threads buy time, depth spends it (rule 6). A pass that holds (Spare or Comfortable for 4 passes, the
/// screen not strained) but is not Spare enough to step up takes one more thread, one at a time,
/// when the next rung would fit on the most this window may use (`cap`): otherwise a fast
/// computer that starts at Easy on one thread would hold there, Comfortable, for ever.
fn add_toward(
    st: &mut AdaptiveState,
    same: &[Past],
    cap: u32,
    cost_up: f64,
    budget: f64,
    can_add: bool,
) -> Option<Reason> {
    let held = same.len() >= 4
        && same.iter().take(4).all(|p| {
            p.zone <= Zone::Comfortable
                && !p.skipped
                && matches!(p.screen, Screen::Clear | Screen::Unknown)
        });
    let worst = same.iter().take(4).map(|p| p.took_ms).fold(0.0, f64::max);
    if held
        && can_add
        && st.threads < cap
        && rescale(
            worst * cost_up * 1.25,
            same.first().map_or(st.threads, |p| p.threads),
            cap,
        ) <= 0.7 * budget
    {
        st.add_thread();
        return Some(Reason::AddedCores);
    }
    None
}

fn screen_clear(same: &[Past], n: usize) -> bool {
    same.len() >= n && same.iter().take(n).all(|p| p.screen == Screen::Clear)
}

/// At Keen or Ludicrous with nothing further to climb: after 16 Spare passes, one thread fewer.
/// Never under a chosen preset ([`Limits::chosen_ceiling`]): nothing there adds the threads back,
/// so the preset would end on a thread or two, its full pass past the period boundary, and a busy
/// band would then step it down to Easy on what was left.
fn thrift(st: &mut AdaptiveState, same: &[Past], limits: &Limits) -> Option<Reason> {
    if limits.chosen_ceiling {
        return None;
    }
    let all_spare = same.len() >= 16 && same.iter().take(16).all(|p| p.zone == Zone::Spare);
    if all_spare && st.threads > 1 {
        st.thrift_from = Some(st.threads);
        st.threads -= 1;
        return Some(Reason::Thrift);
    }
    None
}

/// FT4's ladder: depth 1, depth 2, depth 3 (where it starts: what every preset runs today), and
/// depth 3 with SWL. Single-threaded, so depth is its only lever; its own pass times only.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Ft4Rung {
    Depth1,
    Depth2,
    Depth3,
    Depth3Swl,
}

impl Ft4Rung {
    /// (FT4 depth, SWL).
    pub fn knobs(self) -> (i32, bool) {
        match self {
            Ft4Rung::Depth1 => (1, false),
            Ft4Rung::Depth2 => (2, false),
            Ft4Rung::Depth3 => (3, false),
            Ft4Rung::Depth3Swl => (3, true),
        }
    }
}

/// FT4's budget: done before its 7.5 s boundary from its 6.048 s start.
pub const FT4_BUDGET_MS: f64 = 1_400.0;

/// FT4's controller state: its rung, the times since it was entered, and the holds.
#[derive(Debug, Clone, PartialEq)]
pub struct Ft4State {
    pub rung: Ft4Rung,
    pass: u64,
    entered_at: u64,
    /// The pass times at this rung, newest last (at most 4).
    recent: VecDeque<f64>,
    holds: [Hold; 4],
}

impl Default for Ft4State {
    fn default() -> Self {
        Self {
            rung: Ft4Rung::Depth3,
            pass: 0,
            entered_at: 0,
            recent: VecDeque::new(),
            holds: [Hold::default(); 4],
        }
    }
}

impl Ft4State {
    const ALL: [Ft4Rung; 4] = [
        Ft4Rung::Depth1,
        Ft4Rung::Depth2,
        Ft4Rung::Depth3,
        Ft4Rung::Depth3Swl,
    ];

    fn idx(r: Ft4Rung) -> usize {
        r as usize
    }

    fn enter(&mut self, to: Ft4Rung) {
        let from = self.rung;
        // A rung left within 8 passes of entering it is held, 20 passes doubling to 160.
        if to < from && self.pass.saturating_sub(self.entered_at) <= 8 {
            let h = &mut self.holds[Self::idx(from)];
            h.until = self.pass + (20u64 << h.backoff.min(3)).min(160);
            h.backoff = h.backoff.saturating_add(1);
        }
        self.rung = to;
        self.entered_at = self.pass;
        self.recent.clear();
    }
}

/// Fold one FT4 pass. Down one at once when Tight, two when past the budget; up one after 4
/// Spare passes at this rung, when the next depth (about 1.3 times dearer) is predicted within 70 %
/// of the budget from the worst of those 4, and is not on hold. The same hysteresis as FT8's.
pub fn ft4_step(st: &mut Ft4State, took_ms: f64) -> Option<Ft4Rung> {
    st.pass += 1;
    let f = if took_ms.is_finite() {
        took_ms.max(0.0) / FT4_BUDGET_MS
    } else {
        2.0
    };
    if st.recent.len() == 4 {
        st.recent.pop_front();
    }
    st.recent.push_back(f);
    let from = st.rung;
    let i = Ft4State::idx(from);
    match zone(f) {
        z @ (Zone::Tight | Zone::CutShort) => {
            let steps = if z == Zone::CutShort { 2 } else { 1 };
            let to = Ft4State::ALL[i.saturating_sub(steps)];
            if to != from {
                st.enter(to);
            }
        }
        Zone::Spare => {
            let worst = st.recent.iter().copied().fold(0.0, f64::max);
            let all_spare = st.recent.len() == 4 && st.recent.iter().all(|f| *f <= 0.45);
            if let Some(&next) = Ft4State::ALL.get(i + 1) {
                let held = st.pass < st.holds[Ft4State::idx(next)].until;
                if all_spare && !held && worst * 1.3 * 1.25 <= 0.7 {
                    st.enter(next);
                }
            }
        }
        Zone::Comfortable => {}
    }
    (st.rung != from).then_some(st.rung)
}

#[cfg(test)]
mod tests;
