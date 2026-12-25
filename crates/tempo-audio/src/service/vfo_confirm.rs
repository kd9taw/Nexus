//! DOES THE RADIO SAY THAT IT TRANSMITS ON VFO B? Asked after a B press in Nexus, which locks
//! transmit until it does (`Engine::vfo_b_confirmed`).
//!
//! Yes is all of this, and anything else is no:
//! * `v` names VFO B, on a model whose Hamlib driver reads that from the radio
//!   ([`READS_ITS_VFO_AND_SPLIT`]);
//! * `s` says split off, read from the radio by the same driver;
//! * both asked [`SETTLE_MS`] after the select, for until then Hamlib answers them from its own note
//!   of the select;
//! * and the dial has been read since the select, for that dial is what the licence is judged on.
//!
//! ⛔ `Can get VFO: Y` IS NOT ENOUGH. It means that the driver has a function, not that the function
//! asks the radio: an FT-991's, a K3's and an FT-1000MP's repeat the last select. Nor does the
//! dump's text tell them apart, so the models are listed. The dump names the model, so a network
//! rigctld is judged by the radio behind it.
//!
//! A radio that answers with a receiver's name (Main, Sub) has a rule of its own, which judges every
//! dial it may transmit on ([`super::receiver_follow`]): its answer hands over to that.

use super::*;

/// How long after a VFO select `v` and `s` are asked. Hamlib answers both from its cache for
/// 500 ms (`rig_init`, `cache.timeout_ms`), and a select fills that cache.
const SETTLE_MS: f64 = 600.0;

/// The Hamlib models whose driver reads both the VFO in use and the split from the radio. Read in
/// the source of Hamlib 4.7.1, driver by driver; a model joins only that way.
const READS_ITS_VFO_AND_SPLIT: &[u32] = &[
    // Yaesu, `VS;` with `ST;` or `FT;` (newcat.c): FT-450, FT-950, FT-2000, FTDX9000, FTDX1200,
    // FTDX3000, FTDX10, FT-450D, FT-710.
    1027, 1028, 1029, 1030, 1034, 1037, 1042, 1046, 1049,
    // Yaesu, from the status bytes or memory: FT-1000D, FT-920, FT-890, FT-990, FT-817, FT-818,
    // FT-100.
    1003, 1014, 1015, 1016, 1020, 1041, 1021,
    // Kenwood `FR;` or `IF;` (kenwood.c and the drivers built on it): TS-50S, TS-440S, TS-450S,
    // TS-570D, TS-690S, TS-790, TS-850, TS-870S, TS-940S, TS-2000, TS-570S, TS-480, TS-590S,
    // TS-590SG, TM-D710, TS-890S.
    2001, 2002, 2003, 2004, 2005, 2007, 2009, 2010, 2011, 2014, 2016, 2028, 2031, 2037, 2034, 2041,
    // …and what speaks it: K2, TX-500, FX-4, (tr)uSDX, piHPSDR, SDRuno, SDR Console, and
    // SmartSDR, PowerSDR and Thetis over their CAT ports.
    2021, 2050, 2053, 2055, 2040, 2051, 2056, 2036, 2048, 2054,
    // Ten-Tec Paragon, Alinco DX-77.
    16009, 17001,
];

/// What the loop keeps for the question.
#[derive(Default)]
pub(super) struct VfoConfirm {
    /// No dial has been read since the last select.
    dial_unread: bool,
    /// From when (loop clock, ms) an answer is the radio's.
    settled_at: f64,
    /// The question is due as soon as it may be asked, not on the poll's own cadence.
    ask: bool,
    /// The driver of the radio in use is on the list.
    reads_the_radio: bool,
}

impl VfoConfirm {
    /// The radio's `\dump_caps` was read.
    pub(super) fn caps_read(&mut self, caps: Option<&crate::baud_ladder::RigCaps>) {
        self.reads_the_radio = caps
            .and_then(|c| c.model)
            .is_some_and(|m| READS_ITS_VFO_AND_SPLIT.contains(&m));
    }

    /// Another radio is in use: its dial has not been read.
    pub(super) fn new_radio(&mut self) {
        self.dial_unread = true;
    }
}

impl RadioLoop {
    /// The VFO select `vfo_b` was written at `at` (loop clock, ms) and `answer` came back.
    pub(super) fn vfo_select_written(
        &mut self,
        engine: &Arc<Mutex<Engine>>,
        vfo_b: bool,
        answer: &std::io::Result<()>,
        at: f64,
    ) {
        let took = match answer {
            Ok(()) => true,
            // Unanswered, B may be selected all the same; only the radio's "no" says it is not.
            Err(e) => vfo_b && (is_link_fault(e) || e.kind() != std::io::ErrorKind::Other),
        };
        if took {
            self.vfo_confirm.dial_unread = true;
            self.vfo_confirm.settled_at = at + SETTLE_MS;
            self.vfo_confirm.ask = vfo_b;
        }
        if let Some(mut eng) = self.engine_for_answer(engine) {
            eng.vfo_select_written(vfo_b, took);
        }
    }

    /// A dial was read, and is the one the engine judges.
    pub(super) fn vfo_dial_read(&mut self, eng: &mut Engine) {
        self.vfo_confirm.dial_unread = false;
        eng.vfo_dial_read();
    }

    /// Owe the `v` read now if a B press waits for it. Never while the radio transmits.
    pub(super) fn owe_vfo_question(&mut self, now: f64) {
        // A radio that cannot be asked is not: the turn would be taken from other reads.
        self.vfo_confirm.ask &= self.vfo_read_native != Some(false);
        if self.vfo_confirm.ask && now >= self.vfo_confirm.settled_at && !self.operator_keyed() {
            self.read_turns.owe_now(HeavyRead::Vfo);
        }
    }

    /// The radio answered `v` with `answer`: does it transmit on VFO B (the module header)? Asks `s`
    /// for it, and only while a B press waits.
    pub(super) fn vfo_answered(
        &mut self,
        engine: &Arc<Mutex<Engine>>,
        rig: &mut Rig,
        answer: Option<VfoAnswer>,
        now: f64,
    ) {
        if now < self.vfo_confirm.settled_at
            || self.vfo_confirm.dial_unread
            || self.operator_keyed()
            || !engine_lock(engine).vfo_b_awaits_the_radio()
        {
            return;
        }
        let on_b = match answer {
            Some(VfoAnswer::Vfo(true)) if self.vfo_confirm.reads_the_radio => {
                rig.read_split_as_said().map(|(split, _)| !split)
            }
            // Its own rule has it, except on a satellite pass, where that rule stands aside.
            Some(VfoAnswer::Receiver(_)) => Some(!self.sat_pass_engaged),
            Some(VfoAnswer::Vfo(_)) => Some(false),
            None => None,
        };
        // Answered: from here on it is asked on the poll's own cadence. Unanswered, at the next poll.
        self.vfo_confirm.ask = on_b.is_none();
        if on_b == Some(true) {
            if let Some(mut eng) = self.engine_for_answer(engine) {
                eng.vfo_b_confirmed();
            }
        }
    }
}
