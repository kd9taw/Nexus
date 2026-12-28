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
//! ⭐ AN ICOM ANSWERS THE SELECT ITSELF, and cannot be asked for its VFO. On the models that also say
//! whether split is on ([`TAKES_THE_SELECT`]) its own "OK" to the select is its word, with split read
//! off. ⛔ Not in satellite mode: there Hamlib answers "OK" for the radio and sends nothing
//! (`ic9700_set_vfo`), by what it last read of that mode. So an IC-9100 or IC-9700 is asked for the
//! mode ahead of the select, which also corrects Hamlib, and again with the split. Any split command
//! after the select may have moved the VFO, and voids the "OK".
//!
//! ⛔ `Can get VFO: Y` IS NOT ENOUGH. It means that the driver has a function, not that the function
//! asks the radio: an FT-991's, a K3's and an FT-1000MP's repeat the last select. Nor does the
//! dump's text tell them apart, so the models are listed. The dump names the model, so a network
//! rigctld is judged by the radio behind it.
//!
//! A radio that answers with a receiver's name (Main, Sub) has a rule of its own, which judges every
//! dial it may transmit on ([`super::receiver_follow`]): its answer hands over to that.

use super::*;
use tempo_app::engine::{SplitFromA, VfoSelect};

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

/// The Hamlib models of the Icoms with VFO A and B whose select is answered by the radio (`07`,
/// `FB` or `FA`) and whose split is read from it (`0F`): IC-7700, IC-7100, IC-7300, IC-705, IC-905,
/// IC-7300MKII, and those of [`SATELLITE_MODE`]. The older ones and the Xiegus answer the select too,
/// but Hamlib repeats its own note for their split.
///
/// ⛔ Not the IC-7760 (3092). It has a MAIN and a SUB receiver, and Hamlib gives it no VFO B
/// (`ic7760.c`): the B select goes out as `07 D1`, SUB, which the radio answers "OK" while it
/// transmits on MAIN. Nor can it be asked which receiver is selected.
const TAKES_THE_SELECT: &[u32] = &[3062, 3070, 3073, 3085, 3090, 3094, 3068, 3081];

/// Of those, the IC-9100 and IC-9700.
const SATELLITE_MODE: &[u32] = &[3068, 3081];

/// The Yaesus on which Hamlib puts the receiver on VFO A with every split command, as on the Icoms
/// of [`hamlib_split_reselects_vfo_a`]: FT-991 and FTDX10 (`newcat_set_split_vfo`).
const SPLIT_SELECTS_A: &[u32] = &[1035, 1042];

/// The radios that name their receivers (Main, Sub) rather than VFO A and B: FTDX5000, FTDX101D and
/// MP, FTX-1, TS-990S, IC-7800, IC-7600, IC-7850/7851, IC-7610, IC-7760.
const NAMES_ITS_RECEIVERS: &[u32] = &[1032, 1040, 1044, 1051, 2039, 3056, 3063, 3075, 3078, 3092];

/// How long after an A select the radio did not take it is sent again.
const A_AGAIN_MS: f64 = 2_000.0;

/// How often a radio is asked for its satellite mode while transmit is shut for a satellite's uplink.
const SATELLITE_MODE_AGAIN_MS: f64 = 2_000.0;

/// What the loop keeps for the question.
#[derive(Default)]
pub(super) struct VfoConfirm {
    /// No dial has been read since the last select.
    dial_unread: bool,
    /// From when (loop clock, ms) an answer is the radio's.
    settled_at: f64,
    /// The question is due as soon as it may be asked, not on the poll's own cadence.
    ask: bool,
    /// The model `\dump_caps` names.
    model: Option<u32>,
    /// The last select was answered "OK", so Hamlib and the radio agree on the VFO.
    answered: bool,
    /// The last select was answered that there is none on this link.
    no_select: bool,
    /// …by the radio itself, and how many split commands had gone out then.
    ok: Option<u64>,
    /// The link is new, and the engine has not been told ([`RadioLoop::vfo_unsaid`]).
    link_is_new: bool,
    /// From when (loop clock, ms) an A select not taken may be sent again.
    a_again_at: f64,
}

impl VfoConfirm {
    /// The radio's `\dump_caps` was read.
    pub(super) fn caps_read(&mut self, caps: Option<&crate::baud_ladder::RigCaps>) {
        self.model = caps.and_then(|c| c.model);
    }

    /// The Hamlib model behind the link, where the radio's `\dump_caps` named one.
    pub(super) fn model(&self) -> Option<u32> {
        self.model
    }

    /// Another radio is in use: its dial has not been read.
    pub(super) fn new_radio(&mut self) {
        *self = VfoConfirm {
            dial_unread: true,
            link_is_new: true,
            ..Default::default()
        };
    }

    /// The link is another one: its "OK" to a select is not the last one's.
    pub(super) fn new_link(&mut self) {
        self.ok = None;
    }

    fn reads_the_radio(&self) -> bool {
        self.model
            .is_some_and(|m| READS_ITS_VFO_AND_SPLIT.contains(&m))
    }
}

impl RadioLoop {
    /// The Icom on the line whose "OK" to a VFO select is its own: by the model set, on a daemon of
    /// Nexus's, else by the one its rigctld names.
    fn takes_the_select(&self) -> Option<u32> {
        let model = match &self.rigctld_proc {
            None => self.vfo_confirm.model,
            Some(d) if d.is_hamlib() || d.native().is_some() => Some(self.applied.rig_model),
            Some(_) => None,
        };
        model.filter(|m| TAKES_THE_SELECT.contains(m))
    }

    /// Is this radio known to be out of satellite mode? `None`: it did not say.
    fn out_of_satellite_mode(&self, rig: &mut Rig, model: u32) -> Option<bool> {
        if !SATELLITE_MODE.contains(&model) {
            return Some(true);
        }
        rig.read_func("SATMODE").map(|on| !on)
    }

    /// ⭐ IS THE UPLINK THAT NEXUS CANNOT SET ON THIS RADIO SET BY HAND? In satellite mode, switched on at the
    /// radio, an IC-9100 or IC-9700 transmits on its Sub band, where the operator tuned it. So while
    /// transmit is shut for that uplink the radio is asked for the mode, with nothing keyed; no answer
    /// is no. The other radios of this kind (IC-910, IC-905) cannot be asked.
    pub(super) fn ask_satellite_mode(
        &mut self,
        engine: &Arc<Mutex<Engine>>,
        rig: &mut Rig,
        now: f64,
    ) {
        if !SATELLITE_MODE.contains(&self.applied.rig_model)
            || now < self.satellite_mode_at
            || !rig.has_control()
            || rig.keyed
            || self.cat_link_down()
        {
            return;
        }
        let cat = match self.rigctld_proc.as_ref().and_then(CatDaemon::native) {
            Some(_) => SatCatBackend::NativeCiv,
            None => SatCatBackend::Hamlib,
        };
        {
            let eng = engine_lock(engine);
            if !eng.sat_uplink_may_be_by_hand(cat) || !self.may_move_the_vfo(&eng, now) {
                return;
            }
        }
        self.satellite_mode_at = now + SATELLITE_MODE_AGAIN_MS;
        let on = rig.read_func("SATMODE") == Some(true);
        if let Some(mut eng) = self.engine_for_split(engine) {
            eng.observe_satellite_mode(on);
        }
    }

    /// Write the VFO select. Its answer, and whether an "OK" is the radio's own.
    pub(super) fn select_vfo(&mut self, rig: &mut Rig, vfo_b: bool) -> std::io::Result<()> {
        let icom = self.takes_the_select().filter(|_| vfo_b);
        let sent = icom.is_some_and(|m| self.out_of_satellite_mode(rig, m) == Some(true));
        let answer = rig
            .set_vfo_where_available(if vfo_b { "VFOB" } else { "VFOA" })
            .and_then(|has_one| {
                self.vfo_confirm.no_select = !has_one;
                if has_one {
                    Ok(())
                } else {
                    Err(std::io::Error::other("the radio has no VFO select"))
                }
            });
        self.vfo_confirm.answered = answer.is_ok();
        self.vfo_confirm.ok = (sent && answer.is_ok()).then(|| rig.split_writes());
        answer
    }

    /// Nothing is keyed that a VFO select would move: no over, tune, CW message or voice message of
    /// Nexus's, and no key at the radio. A CW message is one transmission, the gaps between its words
    /// included; one that has not begun moves nothing, and may itself be waiting for the select.
    pub(super) fn may_move_the_vfo(&self, eng: &Engine, now: f64) -> bool {
        !(self.operator_keyed()
            || self.manual_ptt_applied
            || self.holds_tx()
            || self.tuning_keyed
            || self.voice_until_ms.is_some()
            || self.flex_voice_until_ms.is_some()
            || self.voice_tee_until_ms.is_some()
            || now < self.cw_keying_until
            || (eng.cw_sending() && now < self.cw_keying_until + CW_WORD_GAP_MS))
    }

    /// The link to this radio is new: which VFO it is on is not known until it says, or takes an A
    /// select. Only where a split may then go wrong: behind Hamlib, or on Nexus's own CI-V. A radio
    /// that names its receivers has its own rule ([`super::receiver_follow`]).
    pub(super) fn ask_which_vfo_again(&mut self) {
        self.vfo_confirm.link_is_new = true;
    }

    /// Tell the engine of a new link ([`Self::ask_which_vfo_again`]).
    pub(super) fn vfo_unsaid(&mut self, engine: &Arc<Mutex<Engine>>) {
        if !std::mem::take(&mut self.vfo_confirm.link_is_new) {
            return;
        }
        let own_civ = self
            .rigctld_proc
            .as_ref()
            .is_some_and(|d| d.native().is_some());
        if self.applied.cat_available()
            && (own_civ || self.cat_is_hamlib())
            && !NAMES_ITS_RECEIVERS.contains(&self.applied.rig_model)
        {
            if let Some(mut eng) = self.engine_for_answer(engine) {
                eng.vfo_unsaid();
            }
        }
    }

    /// Do the FT screens hold a split of their own here (Split Operation = Rig)?
    pub(super) fn ft_holds_rig_split(&self, eng: &Engine) -> bool {
        use tempo_app::settings::{OperatingMode, SplitMode};
        let s = eng.settings();
        s.operating_mode == OperatingMode::Digital
            && s.split_mode == SplitMode::Rig
            && !eng.cluster_split_active()
    }

    /// Select VFO A ahead of a split ([`Engine::split_needs_vfo_a`]). What the pass or the operator
    /// has on screen went to the VFO selected until now, so mode, dial and repeater settings are
    /// written again, to A, ahead of the split; after an A press, and in a pass that does not tune
    /// this radio's dial, A's own dial is read instead. `false`: the radio did not take the select,
    /// so nothing of the split may go out.
    pub(super) fn select_a_for_a_split(
        &mut self,
        engine: &Arc<Mutex<Engine>>,
        rig: &mut Rig,
        now: f64,
        how: SplitFromA,
        split: bool,
    ) -> bool {
        // Every split command sent so far went out before this select.
        self.note_split_reselected_vfo_a(engine, rig);
        // ⛔ The VFO left is the one that transmits then: no repeater's shift stays on it.
        if mode_is_fm_family(&self.last_mode) && rig.take_shift_off() {
            self.forget_repeater();
        }
        let asked = std::time::Instant::now();
        let answer = self.select_vfo(rig, false);
        let at = now + asked.elapsed().as_secs_f64() * 1000.0;
        self.vfo_select_written(engine, false, &answer, at);
        if answer.is_err() {
            return engine_lock(engine).split_goes_without_vfo_a();
        }
        if self.receiver.selected_by_nexus() {
            self.read_turns.owe(HeavyRead::Vfo);
        }
        // Whatever is read first behind the select is VFO A's dial, and no knob.
        self.vfo_select_unread = Some(false);
        // The TX VFO's mode may have been written with B selected.
        self.last_split_mode = None;
        self.uplink_tone.forget();
        self.operator_split_mode = None;
        // On A all along? Then it holds the dial Nexus knows, and there is nothing to write again.
        let was_on_a = !how.from_b
            && self
                .read_dial(rig, engine, None)
                .is_ok_and(|hz| hz == self.last_dial);
        let Some(mut eng) = self.engine_for_answer(engine) else {
            return true;
        };
        eng.observe_rig_vfo(false);
        let pass = eng.split_is_a_pass_s();
        let writes_the_dial = if pass {
            eng.settings().sat_doppler_downlink()
        } else {
            !how.a_pressed
        };
        if writes_the_dial {
            if split || was_on_a {
                eng.vfo_a_takes_the_dial();
            }
            drop(eng);
            if !was_on_a {
                self.last_dial = 0;
                self.last_mode.clear();
                self.forget_repeater();
            }
        }
        true
    }

    /// The radio took the split command just sent, with nothing keyed.
    pub(super) fn split_taken(&mut self, eng: &mut Engine) {
        eng.vfo_split_written();
        if self
            .rigctld_proc
            .as_ref()
            .is_some_and(|d| d.native().is_some())
        {
            // Its own CI-V writes the VFO that transmits: the one not selected, or the Sub.
            eng.vfo_split_is_the_uplink();
        } else {
            self.split_selected_a(eng);
        }
    }

    /// A split command went to the radio with nothing keyed: does Hamlib put this one on VFO A with
    /// it, and was it on B? Then its dial is VFO A's from here on, and the next read is no knob.
    pub(super) fn split_selected_a(&mut self, eng: &mut Engine) {
        // Unanswered, Hamlib went back to believing A, and then sends no A select with a split.
        let selects_a = self.split_reselects_vfo_a()
            || (self.cat_is_hamlib() && SPLIT_SELECTS_A.contains(&self.applied.rig_model));
        // One the radio did not confirm says nothing: the next dial read asks for the split off again.
        if selects_a && !eng.split_unknown() && eng.vfo_split_selected_a(self.vfo_confirm.answered)
        {
            self.vfo_select_unread = Some(false);
        }
    }

    /// The radio did not take the A select transmit waits for: is it time to send it again?
    pub(super) fn a_select_due(&self, eng: &Engine, now: f64) -> bool {
        eng.vfo_press_waits() || now >= self.vfo_confirm.a_again_at
    }

    /// Does this Icom transmit on VFO B: it took the select, and says that split and satellite mode
    /// are off? `None`: it did not answer.
    fn icom_is_on_b(&self, rig: &mut Rig, model: u32) -> Option<bool> {
        if self.vfo_confirm.ok != Some(rig.split_writes()) || self.sat_pass_engaged {
            return Some(false);
        }
        let split = match self.rigctld_proc.as_ref().and_then(CatDaemon::native) {
            Some(civ) => civ.read_split()?,
            None => rig.read_split_as_said()?.0,
        };
        Some(!split && self.out_of_satellite_mode(rig, model)?)
    }

    /// The VFO select `vfo_b` was written at `at` (loop clock, ms) and `answer` came back.
    pub(super) fn vfo_select_written(
        &mut self,
        engine: &Arc<Mutex<Engine>>,
        vfo_b: bool,
        answer: &std::io::Result<()>,
        at: f64,
    ) -> VfoSelect {
        let took = match answer {
            Ok(()) => VfoSelect::Taken,
            Err(e) if is_link_fault(e) || e.kind() != std::io::ErrorKind::Other => VfoSelect::Lost,
            Err(_) if self.vfo_confirm.no_select => VfoSelect::NoSuch,
            Err(_) => VfoSelect::Refused,
        };
        // Unanswered, B may be selected all the same; only the radio's "no" says it is not.
        if took == VfoSelect::Taken || (vfo_b && took == VfoSelect::Lost) {
            self.vfo_confirm.dial_unread = true;
            self.vfo_confirm.settled_at = at + SETTLE_MS;
            self.vfo_confirm.ask = vfo_b;
        }
        if let Some(mut eng) = self.engine_for_answer(engine) {
            eng.vfo_select_written(vfo_b, took);
        }
        self.vfo_confirm.a_again_at = at + A_AGAIN_MS;
        took
    }

    /// Send the A select again that the radio did not take, if it is time.
    pub(super) fn select_a_again(&self, eng: &mut Engine, now: f64) {
        if now >= self.vfo_confirm.a_again_at {
            eng.vfo_a_again();
        }
    }

    /// The radio answered `v` with VFO A or B, asked at `now`. Its own word, unless Hamlib may still
    /// be answering from its note of the last select.
    pub(super) fn vfo_said(&self, eng: &mut Engine, vfo_b: bool, now: f64) {
        if self.vfo_confirm.reads_the_radio()
            && now >= self.vfo_confirm.settled_at
            && !self.operator_keyed()
        {
            eng.vfo_said(vfo_b);
        }
    }

    /// A dial was read, and is the one the engine judges.
    pub(super) fn vfo_dial_read(&mut self, eng: &mut Engine, hz: u64) {
        self.vfo_confirm.dial_unread = false;
        if eng.vfo_dial_read(hz) {
            // What is written ahead of a key later in this tick ([`Self::ensure_commanded`]) is the
            // selected VFO's dial, and not the one before it.
            self.cur_dial = eng.settings().dial_hz();
        }
    }

    /// Owe the `v` read now if a B press waits for it. Never while the radio transmits.
    pub(super) fn owe_vfo_question(&mut self, now: f64) {
        // A radio that cannot be asked is not: the turn would be taken from other reads.
        self.vfo_confirm.ask &=
            self.vfo_read_native != Some(false) || self.takes_the_select().is_some();
        if self.vfo_confirm.ask && now >= self.vfo_confirm.settled_at && !self.operator_keyed() {
            self.read_turns.owe_now(HeavyRead::Vfo);
        }
    }

    /// The radio answered `v` with `answer`, or cannot be asked it (`None`): does it transmit on VFO B
    /// (the module header)? Asks `s` for it, and only while a B press waits.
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
        let on_b = match (self.takes_the_select(), answer) {
            (Some(icom), _) => self.icom_is_on_b(rig, icom),
            (_, Some(VfoAnswer::Vfo(true))) if self.vfo_confirm.reads_the_radio() => {
                rig.read_split_as_said().map(|(split, _)| !split)
            }
            // Its own rule has it, except on a satellite pass, where that rule stands aside.
            (_, Some(VfoAnswer::Receiver(_))) => Some(!self.sat_pass_engaged),
            (_, Some(VfoAnswer::Vfo(_))) => Some(false),
            (_, None) => None,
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
