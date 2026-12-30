//! The radio's receiver follows the Moon: WSJT-X's Doppler methods for moonbounce, receive only.
//!
//! The operator tunes the SKED frequency, the one agreed with the other station, and it stays the
//! dial everywhere in Nexus (the log, spots, other programs, the saved dial). Only the radio loop
//! asks for another one, [`Engine::rig_dial_hz`]: the sked frequency plus WSJT-X's Rx figure
//! (`widgets/astro.cpp:195-213` of WSJT-X 3.0.2). Every reading of the radio's dial is turned back
//! into the sked frequency before anything else hears of it ([`Engine::moon_reading`]).
//!
//! - **None** is where every start of Nexus begins, and there nothing here does anything.
//! - **⛔ While a method is picked nothing keys** ([`TxDialUnknown::MoonSteered`]): without a
//!   transmit frequency of its own, an over would go out on the steered receive frequency.
//! - **At most one write a second**, only when the whole-hertz figure changed, never in seconds 55
//!   to 60 of the minute, where both ends change over, and never under a key.
//! - **A write the radio did not answer is not repeated**: the next second writes the frequency of
//!   that moment. After [`TRIES`] without an answer only every [`SLOW_GAP_MS`], as each one holds
//!   the radio loop for the link's whole waiting time.
//! - **The knob moves the sked frequency** by as much as it was turned, as in WSJT-X
//!   (`mainwindow.cpp:12516`: the sked frequency is the reading less the correction).
//! - **⛔ Only the operator moves the sked frequency: a dial Nexus steered to never becomes it.**
//!   [`Engine::moon_reading`] is the one place that sees to it, as every reading of the radio in use
//!   passes it. The dial of a VFO or receiver just selected is that one's own, unless Nexus steered
//!   it there: the VFO in use, handed in once more, or one left ([`Engine::moon_leaves_a_vfo`]).
//! - **One list of reasons** ([`Engine::moon_refusal`]) refuses a pick and ends the steering.

use super::*;

/// Below it nobody works off the Moon.
const FROM_HZ: u64 = 50_000_000;
/// Seconds of the minute from which no figure is written.
const QUIET_FROM_S: f64 = 55.0;
const GAP_MS: f64 = 1_000.0;
/// Writes in a row without an answer, after which the next ones wait longer.
const TRIES: u32 = 3;
const SLOW_GAP_MS: f64 = 10_000.0;
/// How far the Moon moves the VFO in use within the minutes after the other was made equal to it.
const COPY_HZ: u64 = 100;
/// Further than the knob comes between two readings of the dial, but for a fast spin in steps of a
/// kilohertz or more: the other VFO, picked at the radio.
const JUMP_HZ: u64 = 10_000;

/// The Moon's shifts on a frequency in Hz at a Unix time, for the own grid square and the DX
/// station's: WSJT-X's SelfDop, and its DxDop with a DX grid. `None` for an own grid that is none.
pub type MoonFigures = fn(&str, Option<&str>, f64, i64) -> Option<(f64, Option<f64>)>;

/// WSJT-X's Doppler methods offered, None aside.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MoonMethod {
    /// "Constant frequency on Moon" (WSJT-X's method 2).
    Constant,
    /// "Full Doppler to DX Grid" (its method 1).
    Full,
}

impl MoonMethod {
    fn code(self) -> &'static str {
        match self {
            Self::Constant => "constant",
            Self::Full => "full",
        }
    }

    /// WSJT-X's Rx figure, `correction.rx` in `widgets/astro.cpp:195-213`. Its two shifts are whole
    /// hertz there (`lib/astro0.f90:65-66`), and the half of one is a division of integers.
    fn rx_hz(self, self_dop: f64, dx_dop: Option<f64>) -> Option<i64> {
        match self {
            Self::Constant => Some(self_dop.round() as i64 / 2),
            Self::Full => dx_dop.map(|hz| hz.round() as i64),
        }
    }
}

/// The steering while a method is picked. All frequencies are in Hz.
pub(super) struct MoonSteer {
    method: MoonMethod,
    dx_grid: String,
    figures: MoonFigures,
    /// The sked frequency and the Rx figure of the last write asked for.
    sked: u64,
    rx: i64,
    /// What that write said, and what the loop is to have on the radio: the same, until the radio
    /// did not answer or reads back rounded.
    asked: u64,
    dial: u64,
    /// What the radio last confirmed or read back, and the sked frequency it stands for.
    held: u64,
    held_sked: u64,
    /// Nexus steered it there; the knob has not moved it since.
    steered: bool,
    /// The next write goes at once: just picked, or CAT was away.
    at_once: bool,
    /// The last write has no answer, and how many before it had none.
    waiting: bool,
    unanswered: u32,
    /// The radio has not read back the last write yet, so a rounded one may still come.
    unread: bool,
    /// The radio read back a frequency that is no whole ten hertz: it rounds nothing.
    exact: bool,
    /// The knob was turned: the next write waits a second from now.
    turned: bool,
    cat_down: bool,
    last_write_ms: f64,
}

/// One dial write the radio loop is to make.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MoonWrite {
    pub hz: u64,
    sked: u64,
    rx: i64,
    /// The operator tuned: this is that QSY, which goes out as any other.
    pub qsy: bool,
}

impl Engine {
    /// Pick a Doppler method (`None` = WSJT-X's None), or give the one picked another DX grid.
    /// `Err` is the reason it is refused, as a code the panel has words for; what was picked before
    /// then stands.
    pub fn moon_pick(
        &mut self,
        method: Option<MoonMethod>,
        dx_grid: &str,
        figures: MoonFigures,
    ) -> Result<(), &'static str> {
        let Some(method) = method else {
            self.moon_leaves_a_vfo();
            self.moon = None;
            self.moon_ended = None;
            return Ok(());
        };
        let now = now_unix_secs() as i64;
        self.moon_refusal(method, dx_grid, figures, now)?;
        if self.cat_status.0 != Some(true) {
            return Err("noCat");
        }
        if self.aprs_iss_keyed() {
            return Err("keyed");
        }
        self.moon_ended = None;
        if let Some(m) = self.moon.as_mut() {
            m.at_once |= m.method != method;
            m.method = method;
            m.dx_grid = dx_grid.to_string();
            return Ok(());
        }
        let dial = self.settings.dial_hz();
        self.moon = Some(MoonSteer {
            method,
            dx_grid: dx_grid.to_string(),
            figures,
            sked: dial,
            rx: 0,
            asked: dial,
            dial,
            held: dial,
            held_sked: dial,
            steered: false,
            at_once: true,
            waiting: false,
            unanswered: 0,
            unread: false,
            exact: false,
            turned: false,
            cat_down: false,
            last_write_ms: 0.0,
        });
        Ok(())
    }

    /// Why the radio may not be steered now, else the Rx figure of `unix`.
    fn moon_refusal(
        &self,
        method: MoonMethod,
        dx_grid: &str,
        figures: MoonFigures,
        unix: i64,
    ) -> Result<i64, &'static str> {
        use crate::settings::OperatingMode;
        let sked = self.settings.dial_hz();
        let tier = self.app.tier();
        let eme = tier == Tier::Jt65 || (tier == Tier::Q65 && self.active_slot_secs() == 60.0);
        if !eme || self.settings.operating_mode != OperatingMode::Digital {
            return Err("mode");
        }
        if sked < FROM_HZ {
            return Err("below50");
        }
        if self.sat_tune.is_some() || self.sat_pick_waiting.is_some() {
            return Err("satellite");
        }
        if self.split_tx_mhz.is_some() || !matches!(self.split_verdict(), TxFreqVerdict::Simplex(_))
        {
            return Err("split");
        }
        if self.rit_hz != 0 {
            return Err("rit");
        }
        if self.xit_hz_effective() != 0 {
            return Err("xit");
        }
        let dx = Some(dx_grid.trim()).filter(|g| !g.is_empty());
        let (own, dx) =
            figures(self.settings.mygrid.trim(), dx, sked as f64, unix).ok_or("noGrid")?;
        let rx = method.rx_hz(own, dx).ok_or("noDxGrid")?;
        let mhz = sked.saturating_add_signed(rx) as f64 / 1e6;
        if !self.emission_in_use_allowed_as(OperatingMode::Digital, mhz, self.tx_data_frame()) {
            return Err("license");
        }
        Ok(rx)
    }

    /// Is a method picked? The radio loop asks nothing else here while none is.
    pub fn moon_steering(&self) -> bool {
        self.moon.is_some()
    }

    /// The dial the radio is to have: the sked frequency with the Moon's correction while a method
    /// is picked, else the dial itself.
    pub fn rig_dial_hz(&self) -> u64 {
        (self.moon.as_ref()).map_or_else(|| self.settings.dial_hz(), |m| m.dial)
    }

    /// [`Self::rig_dial_hz`] with a frequency just tuned in Nexus already in it, before the loop
    /// sends that one. It is what tells a retune still waiting from the Moon's own correction
    /// (`service/receiver_follow.rs`): the sked frequency never can, as the radio is beside it.
    pub fn rig_dial_asked_hz(&self) -> u64 {
        let dial = self.settings.dial_hz();
        match &self.moon {
            Some(m) if dial == m.sked => m.dial,
            Some(m) => dial.saturating_add_signed(m.rx),
            None => dial,
        }
    }

    /// The radio loop, every tick, before it reads the dial it is to push: the write that is due
    /// now, if any. `cat_up`: the radio answers. `may_write`: nothing is keyed, by Nexus or at the
    /// radio, and a dial can go out. Ends the steering where it may not go on.
    pub fn moon_due(&mut self, now_ms: f64, cat_up: bool, may_write: bool) -> Option<MoonWrite> {
        let m = self.moon.as_ref()?;
        let rx = match self.moon_refusal(m.method, &m.dx_grid, m.figures, (now_ms / 1e3) as i64) {
            Ok(rx) => rx,
            Err(why) => {
                self.moon_leaves_a_vfo();
                self.moon = None;
                self.moon_ended = Some(why);
                return None;
            }
        };
        let sked = self.settings.dial_hz();
        let m = self.moon.as_mut()?;
        m.at_once |= m.cat_down && cat_up;
        m.cat_down = !cat_up;
        if !cat_up || !may_write {
            return None;
        }
        let due = MoonWrite {
            hz: sked.saturating_add_signed(rx),
            sked,
            rx,
            qsy: sked != m.sked,
        };
        if due.qsy || m.at_once {
            return Some(due);
        }
        if std::mem::take(&mut m.turned) {
            m.last_write_ms = now_ms;
        }
        let gap = if m.unanswered < TRIES {
            GAP_MS
        } else {
            SLOW_GAP_MS
        };
        // (`abs`: the wall clock may step back.)
        let quiet = (now_ms / 1e3).rem_euclid(60.0) >= QUIET_FROM_S;
        ((m.waiting || due.hz != m.asked) && !quiet && (now_ms - m.last_write_ms).abs() >= gap)
            .then_some(due)
    }

    /// The loop makes `write` in this tick.
    pub fn moon_writes(&mut self, write: MoonWrite, now_ms: f64) {
        if let Some(m) = self.moon.as_mut() {
            (m.sked, m.rx) = (write.sked, write.rx);
            (m.asked, m.dial) = (write.hz, write.hz);
            if write.hz == m.held {
                (m.held_sked, m.waiting) = (write.sked, false); // there already: nothing goes out
            }
            (m.at_once, m.turned) = (false, false);
            m.last_write_ms = now_ms;
        }
    }

    /// The radio took the dial `hz`.
    pub(super) fn moon_took(&mut self, hz: u64) {
        if let Some(m) = self.moon.as_mut().filter(|m| m.dial == hz) {
            (m.held, m.held_sked, m.steered) = (hz, m.sked, true);
            (m.waiting, m.unanswered, m.unread) = (false, 0, true);
        }
    }

    /// The radio did not take the dial, or did not answer: it is taken to be where it was, and the
    /// next write is the one of its own second.
    pub fn moon_not_taken(&mut self) {
        if let Some(m) = self.moon.as_mut() {
            m.dial = m.held;
            (m.waiting, m.unread) = (true, true);
            m.unanswered = m.unanswered.saturating_add(1);
        }
    }

    /// The radio says its dial is `hz`, on every reading.
    pub(super) fn moon_read(&mut self, hz: u64) {
        if let Some(m) = (self.moon.as_mut()).filter(|m| m.unread && hz == m.asked) {
            m.unread = false;
            m.exact |= !hz.is_multiple_of(10);
        }
    }

    /// The VFO or receiver in use is left where it was steered to: that dial stands for this sked
    /// frequency from here on, after the steering has ended too.
    pub(super) fn moon_leaves_a_vfo(&mut self) {
        if let Some(m) = &self.moon {
            self.moon_vfos.retain(|v| v.0 != m.held);
            self.moon_vfos.push((m.held, m.held_sked));
        }
    }

    /// A reading that is not the dial the loop had, turned into the operator's: `None` when it is
    /// Nexus's own write (as it stands or rounded by the radio), else the sked frequency the knob, or
    /// a VFO or receiver selected, moved to.
    pub(super) fn moon_reading(&mut self, hz: u64, vfo_select: bool) -> Option<u64> {
        let sked = self.settings.dial_hz();
        // Back on one that was left: it is still beside its sked frequency by the figure of then.
        // (Never for a turning knob, which passes the same dial again with another figure.)
        let held = self.moon.as_ref().map_or(hz, |m| m.held);
        let jump = vfo_select || hz.abs_diff(held) > JUMP_HZ;
        let left = |v: &&(u64, u64)| jump && (v.0 == hz || (vfo_select && rounded(hz, v.0)));
        let left = self.moon_vfos.iter().rev().find(left).map(|v| v.1);
        if self.moon.is_none() {
            return Some(left.filter(|_| vfo_select).unwrap_or(hz));
        }
        let m = self.moon.as_mut()?;
        if hz == m.held {
            // Where it was: a dial tuned in Nexus did not go out, so that dial stands again.
            m.sked = m.held_sked;
            return (sked != m.held_sked).then_some(m.held_sked);
        }
        if hz == m.asked || (m.unread && !m.exact && rounded(hz, m.asked)) {
            (m.held, m.held_sked, m.dial, m.steered) = (hz, m.sked, hz, true);
            (m.waiting, m.unanswered, m.unread) = (false, 0, false);
            return None;
        }
        // The other VFO picked at the radio looks like a far turn of the knob, so one of those may
        // leave a VFO too. (Not one under way in a fast spin: no dial of that was steered to.)
        let leaves = vfo_select || (jump && m.steered);
        let knob = (m.held_sked).saturating_add_signed(hz as i64 - m.held as i64);
        // A VFO never steered is on its own sked frequency, one made equal to the other at the radio
        // (A=B) a moment ago is not.
        let own = vfo_select && hz.abs_diff(m.held) > COPY_HZ;
        let to = left.unwrap_or(if own { hz } else { knob });
        // A radio that rounds stays off the write by what it rounded away.
        let off = if m.waiting || vfo_select {
            0
        } else {
            m.asked as i64 - m.held as i64
        };
        if leaves {
            self.moon_leaves_a_vfo();
        }
        let m = self.moon.as_mut()?;
        (m.held, m.held_sked, m.dial, m.sked) = (hz, to, hz, to);
        m.asked = hz.saturating_add_signed(off);
        (m.waiting, m.unread, m.steered) = (false, false, false);
        (m.turned, m.at_once) = (!vfo_select, m.at_once || vfo_select);
        Some(to)
    }

    /// Another radio is chosen, or Nexus closes: the steering ends, and the one being left owes a
    /// last write, to the sked frequency ([`Self::take_moon_left`]).
    pub fn moon_leaves(&mut self) {
        self.moon_vfos.clear();
        if self.moon.take().is_some() {
            self.moon_left = Some(self.settings.dial_hz());
            self.moon_ended = Some("radio");
        }
    }

    pub fn take_moon_left(&mut self) -> Option<u64> {
        self.moon_left.take()
    }

    /// The steering as the FT screen shows it; `None` while none is picked and none ended by itself.
    pub(super) fn moon_shown(&self) -> Option<crate::dto::MoonSteer> {
        let (method, rx_hz, dial_hz, state) = match (&self.moon, self.moon_ended) {
            (Some(m), _) => {
                let state = match () {
                    () if m.cat_down => "catDown",
                    () if m.waiting => "waiting",
                    () => "follows",
                };
                (m.method.code(), m.rx, m.dial, state)
            }
            (None, Some(why)) => ("none", 0, self.settings.dial_hz(), why),
            (None, None) => return None,
        };
        Some(crate::dto::MoonSteer {
            method: method.to_string(),
            rx_hz,
            dial_mhz: dial_hz as f64 / 1e6,
            state: state.to_string(),
        })
    }
}

/// Is `hz` what a radio with a coarser step makes of `asked`: on that step, and within it?
fn rounded(hz: u64, asked: u64) -> bool {
    [10, 20, 50, 100]
        .iter()
        .any(|step| hz.is_multiple_of(*step) && hz.abs_diff(asked) < *step)
}
