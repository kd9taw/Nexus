//! THE TONE OF AN FM SATELLITE, ON THE VFO THAT TRANSMITS.
//!
//! A pass on VFO A and B transmits on B, and the tone goes out as one `C`, which names no VFO: it
//! lands on A. So once A holds the bird's mode and tone, A is copied to B, and the uplink is written
//! into B behind that. Only on a radio known to keep a tone for each VFO and to have a copy that
//! takes it along ([`COPIES`]). Any other is sent what it always was, and the operator is told to set
//! the tone by hand.
//!
//! ⛔ A COPY IS DONE WHEN THE RADIO SHOWS IT. Hamlib answers "OK" to its own copy command whatever the
//! radio said (newcat.c, "nothing to validate"). So the copy goes out raw, and the radio is asked
//! what each VFO holds (`IF;`, `OI;`): before it, and VFO B again behind it. That names the mode and
//! whether a tone is on, not which tone. So where VFO B has a tone on already, it is copied to without
//! one first: a tone on it after that came with the second copy.
//!
//! ⛔ FROM THE COPY UNTIL THE RADIO HAS TAKEN THE UPLINK, VFO B MAY HOLD THE DOWNLINK. Copy and uplink
//! are one write, transmit is locked from it on by the split being unknown
//! (`Engine::rig_split_unknown`), and the uplink is asked for again until it is taken, into a key at
//! the radio too, which would be on the downlink. Hamlib is not told that VFO B changed, and answers
//! an uplink equal to its note of VFO B with "OK" and sends nothing. So where the radio did not show
//! the uplink on VFO B, it goes out twice, first [`OFF_HZ`] beside it
//! ([`RadioLoop::write_split_freq`]).
//!
//! ⛔ NO COPY GOES INTO A KEY. The radio itself is asked right ahead of it (`TX;`), because Hamlib may
//! answer its own PTT question from a note up to a second old. No answer is no copy. A key of
//! Nexus's waits for the copy as for a repeater's tone ([`RadioLoop::repeater_first`]).
//!
//! ⛔ A QUESTION THE RADIO LEAVES UNANSWERED HOLDS UP NO STOP. rigctld then holds the line for the
//! radio's whole timeout, 2 s, but the loop waits for 0.7 s, and sends nothing more meanwhile but a
//! key line or a stop ([`Rig::ask_raw`]). The uplink goes out as soon as the line is free, alone; from
//! then on the radio has to answer the questions with transmit open, before a split of Nexus's waits
//! for them again ([`UplinkTone::uplink_first`]).
//! None goes out behind the start of a voice memory, whose stop it would hold up
//! ([`RadioLoop::may_ask_the_radio`]).
//!
//! ⛔ A RADIO THAT NEVER ANSWERS IS ASKED AT EVERY BIRD ALL THE SAME, up to about seven seconds without
//! transmit. Taken for silent from the first bird on, a key pressed right behind the next pick would go
//! out at once, with the last bird's tone on VFO B.
//!
//! WSJT-X has no such feature to follow.

use super::*;

/// The uplink is written this far beside itself first, where Hamlib may otherwise not send it.
const OFF_HZ: u64 = 100;
/// How soon an uplink the radio did not take behind a copy is sent again.
const LOST_AGAIN_MS: f64 = 500.0;
/// How long after a copy the radio did not take it is asked again.
const AGAIN_MS: f64 = 2_000.0;
/// How many copies may go unanswered, or not carried out, before the tone is left to the operator.
const TRIES: u8 = 3;
/// How long after a voice memory's start the radio is asked nothing for a copy. By then its own word
/// that it transmits has been read, and holds the copy as for its microphone, or that it is done.
const VOICE_MEM_SEEN_WITHIN: Duration = Duration::from_secs(5);

/// What the CAT status says when the tone, `{{tone}}`, could not be put on the uplink VFO.
///
/// ⚠️ The UI matches this exact sentence (`ui/src/features/catDetail.ts`): change both together.
pub(super) const SAT_TONE_BY_HAND: &str =
    "Nexus could not put this satellite's {{tone}} Hz tone on \
     the uplink VFO: set it there by hand.";

/// The Hamlib models known to keep a tone for each VFO, and to take it along with a copy of A to B.
///
/// ⚠️ A MODEL, BECAUSE NOTHING ELSE SAYS IT. Hamlib does not, and a copy overwrites all of VFO B. Known
/// of the FT-991 alone, from an operator's own log and table of a pass (#762): tone off on A with
/// 67.0 Hz on B, which had got there by Hamlib's own copy. A model joins when an owner has shown it.
const COPIES: &[u32] = &[1035];

/// What a VFO holds, as the radio gives it (`IF;`, `OI;`): two letters, a memory channel (3), the
/// frequency (9), the clarifier (7), the mode, VFO or memory, the tone switch and four more.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Held {
    hz: u64,
    mode: u8,
    /// `0` = no tone.
    tone: u8,
    /// A VFO, and not a memory channel.
    vfo: bool,
}

impl Held {
    fn read(rig: &mut Rig, ask: &str) -> Option<Held> {
        let said = rig.ask_raw(ask)?;
        let b = said.as_bytes();
        if b.len() != 28 || b[27] != b';' || b[..2] != ask.as_bytes()[..2] {
            return None;
        }
        Some(Held {
            hz: std::str::from_utf8(&b[5..14]).ok()?.parse().ok()?,
            mode: b[21],
            vfo: b[22] == b'0',
            tone: b[23],
        })
    }

    /// The mode, and whether a tone is on: which one it is, the radio does not say.
    fn is_set_as(&self, other: &Held) -> bool {
        self.mode == other.mode && self.tone == other.tone
    }
}

/// Does the radio transmit, by its own answer? Hamlib's `t` may be a note of an earlier one, and with a
/// radio keyed by a line of its CAT port it is that line.
fn radio_transmits(rig: &mut Rig) -> Option<bool> {
    match rig.ask_raw("TX;")?.as_str() {
        "TX0;" => Some(false),
        "TX1;" | "TX2;" => Some(true),
        _ => None,
    }
}

/// What became of a copy.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Went {
    /// The radio shows it on VFO B.
    Shown,
    /// The radio shows VFO B without it.
    Refused,
    /// It may have been done, or not.
    Unanswered,
    /// Not sent: the radio transmits.
    NotIntoAKey,
    /// Not sent: the radio did not answer.
    Nowhere,
}

/// The uplink a tone is for: the tone (tenths of Hz, 0 = none) and the transponder's uplink.
type Uplink = (u32, u64);

/// The tone on the receive VFO.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
enum OnReceive {
    /// As the repeater's settings put it there.
    #[default]
    AsSent,
    /// On the uplink VFO, so to be switched off here; this often not taken.
    OffDue(u8),
    /// Switched off here.
    Off,
    /// To be sent again ahead of a copy: another bird, or a new link, or VFO A selected again. What
    /// Nexus sent last may have gone to VFO B, or been changed at the radio.
    NotKnown,
}

/// What the loop keeps for it.
#[derive(Default)]
pub(super) struct UplinkTone {
    /// The FM uplink held now, on VFO B.
    wanted: Option<Uplink>,
    /// The one VFO B has been set up for, or given up on.
    settled: Option<Uplink>,
    /// …and it was set up: VFO A was copied to it.
    copied: bool,
    /// What VFO B was shown to hold, and the dial it is worked on: the same bird picked again needs no
    /// copy while neither has changed.
    proven: Option<(Uplink, u64)>,
    /// Copies not answered, or not carried out.
    tries: u8,
    /// From when (loop clock, ms) the radio may be asked again.
    again_at: f64,
    /// The radio did not carry out a copy [`TRIES`] times on this link.
    no_copy: bool,
    /// The tone the operator was told to set by hand.
    by_hand: Option<f32>,
    /// VFO B may hold the downlink, and Hamlib's note of it is not to be relied on.
    overwritten: bool,
    /// …but the radio has shown the uplink on it since.
    shown: bool,
    /// The uplink last written to VFO B (Hz), which may not have it; 0 once any other split was asked for,
    /// or split off.
    written_hz: u64,
    /// A question was not answered: the uplink goes out without one, until the radio answers again.
    uplink_first: bool,
    /// The radio showed a tone on VFO B behind the last copy.
    tone_on_b: bool,
    on_receive: OnReceive,
    /// The tone VFO A had, where it is to be sent again: what the next one is a change from.
    had: Option<f32>,
}

impl UplinkTone {
    /// Another link to the radio.
    pub(super) fn new_link(&mut self) {
        (self.no_copy, self.uplink_first) = (false, false);
        self.forget();
    }

    /// What VFO B holds is not known any more.
    pub(super) fn forget(&mut self) {
        self.proven = None;
        self.not_set_up();
    }

    fn not_set_up(&mut self) {
        (self.settled, self.copied) = (None, false);
        self.tries = 0;
        if self.wanted.is_some() && self.on_receive == OnReceive::AsSent {
            self.on_receive = OnReceive::NotKnown;
        }
    }

    /// The repeater's settings were just taken: their tone is on the receive VFO.
    pub(super) fn sent_to_receive(&mut self) {
        self.on_receive = self.off_due();
        self.had = None;
    }

    /// With its tone on the uplink VFO, the receive VFO's is to go off.
    fn off_due(&self) -> OnReceive {
        match self.wanted {
            Some((tone, _)) if tone > 0 && self.copied && !self.is_due() => OnReceive::OffDue(0),
            _ => OnReceive::AsSent,
        }
    }

    /// The tone on the receive VFO ahead of one that is sent again for a copy.
    pub(super) fn had(&self) -> Option<f32> {
        self.had
    }

    #[cfg(test)]
    pub(super) fn left_by_hand(&self) -> Option<f32> {
        self.by_hand
    }

    /// Is the uplink VFO still to be set up?
    pub(super) fn is_due(&self) -> bool {
        self.wanted.is_some() && self.settled != self.wanted
    }

    /// Not taken: once more in a while, or the operator's to set.
    fn missed(&mut self, now: f64) -> bool {
        self.tries += 1;
        self.again_at = now + AGAIN_MS;
        self.tries >= TRIES
    }
}

impl UplinkTone {
    /// A split goes to the radio now (`None`: split off): the uplink a pass may have lost is owed no more,
    /// unless this is it.
    pub(super) fn split_asked(&mut self, tx_mhz: Option<f64>) {
        if tx_mhz.map(|mhz| (mhz * 1_000_000.0).round() as u64) != Some(self.written_hz) {
            self.written_hz = 0;
        }
    }
}

impl RadioLoop {
    /// Is VFO A copied to VFO B on this radio ([`COPIES`])? `None`: it is not known which it is.
    ///
    /// ⛔ NOT WHERE HAMLIB KEYS IT BY A LINE OF THE CAT PORT. The microphone is never seen there
    /// afterwards, so nobody would know of an over that was on the wrong frequency.
    fn copies_to_the_uplink(&self) -> Option<bool> {
        let model = match &self.rigctld_proc {
            None => self.vfo_confirm.model()?,
            Some(d) if d.is_hamlib() => self.applied.rig_model,
            Some(_) => return Some(false),
        };
        Some(
            COPIES.contains(&model)
                && !keys_on_the_cat_port(&self.applied)
                && !self.uplink_tone.no_copy,
        )
    }

    /// Ahead of the repeater's settings: which FM uplink is held on VFO B? With none held any more a
    /// tone switched off on the receive VFO is the repeater's own again, and goes out with it.
    pub(super) fn look_at_the_uplink(&mut self, engine: &Mutex<Engine>, rig: &Rig) {
        let uplink = {
            let eng = engine_lock(engine);
            eng.sat_uplink_on_the_radio(self.uplink_tone.overwritten)
                .filter(|_| self.copies_to_the_uplink() == Some(true))
                .filter(|_| {
                    rig.has_control() && eng.sat_tx_mode().is_some_and(|md| mode_is_fm_family(&md))
                })
                .filter(|&(_, hz)| eng.sat_split_tx_vfo(hz, self.sat_cat_backend()) == Ok("VFOB"))
        };
        let wanted = uplink.map(|(centre, _)| ((self.cur_fm.2 * 10.0).round() as u32, centre));
        if wanted != self.uplink_tone.wanted {
            self.uplink_tone.wanted = wanted;
            self.uplink_tone.again_at = 0.0;
            self.uplink_tone.not_set_up();
            if wanted.is_some() && self.uplink_tone.proven.map(|p| p.0) == wanted {
                (self.uplink_tone.settled, self.uplink_tone.copied) = (wanted, true);
                self.uplink_tone.sent_to_receive();
            }
        }
        // Let go, VFO B is as it was until the radio is seen on another dial, or in another split.
        let other_split = {
            let eng = engine_lock(engine);
            matches!(eng.standing_split(), Some((_, false)))
        };
        self.uplink_tone.proven = self.uplink_tone.proven.and_then(|(on, dial)| {
            if self.uplink_tone.wanted == Some(on) {
                Some((on, self.cur_dial))
            } else {
                (wanted.is_none() && dial == self.cur_dial && !other_split).then_some((on, dial))
            }
        });
        if self.uplink_tone.wanted.is_none() {
            self.uplink_tone.not_set_up();
            if self.uplink_tone.on_receive != OnReceive::AsSent {
                self.uplink_tone.sent_to_receive();
                let proven = self.uplink_tone.proven;
                self.forget_repeater();
                self.uplink_tone.proven = proven;
            }
        } else if self.uplink_tone.is_due()
            && self.uplink_tone.on_receive != OnReceive::AsSent
            && !self.uplink_tone.no_copy
            && !self.tone_refused()
        {
            // What is copied is on VFO A for certain: this step's push sends it again.
            if let Some(sent) = self.last_fm.take() {
                self.uplink_tone.had = Some(sent.2);
            }
        }
    }

    /// Did the radio refuse the repeater's settings, tone and all, as often as they are sent?
    fn tone_refused(&self) -> bool {
        self.fm_push_missed.as_ref() == Some(&self.cur_fm)
    }

    /// Which daemon serves this radio, for the uplink's VFO.
    pub(super) fn sat_cat_backend(&self) -> SatCatBackend {
        match self.rigctld_proc.as_ref().and_then(CatDaemon::native) {
            Some(_) => SatCatBackend::NativeCiv,
            None => SatCatBackend::Hamlib,
        }
    }

    /// Does the uplink VFO still wait for its tone, with a link to bring it?
    pub(super) fn uplink_tone_waits(&self) -> bool {
        self.uplink_tone.is_due() && !self.cat_link_down()
    }

    /// With no split asked for: ask for the uplink again where the copy could not go out with it, or
    /// where VFO B may still hold the downlink. Taken in this step where the radio is on VFO A:
    /// between two steps a request not taken is judged as no split, with the old one on the radio.
    /// Else the next step takes it, behind the A select it needs, and transmit is locked as it is.
    pub(super) fn ask_for_the_uplink_again(
        &mut self,
        engine: &Mutex<Engine>,
        rig: &mut Rig,
        now: f64,
    ) -> Option<Option<f64>> {
        let uplink_due =
            self.uplink_tone.overwritten || (self.uplink_tone.is_due() && !self.repeater_due);
        let off_due = matches!(self.uplink_tone.on_receive, OnReceive::OffDue(_));
        if !(uplink_due || off_due) || now < self.uplink_tone.again_at || self.cat_link_down() {
            return None;
        }
        // An over at the microphone is on the downlink then: the uplink goes into it, as a correction
        // does. Nexus's own keys are locked.
        let lost = self.uplink_tone.overwritten;
        {
            let eng = engine_lock(engine);
            if eng.split_request_pending()
                || rig.keyed
                || self.manual_ptt_applied
                || !(lost || self.may_ask_the_radio(&eng, now))
            {
                return None;
            }
        }
        if !uplink_due {
            self.take_the_tone_off_receive(rig, now);
            return None;
        }
        if !lost {
            // All that a copy asks, in its order, before anything is locked for it.
            if self.uplink_tone.uplink_first && self.both_vfos(rig).is_none() {
                self.missed_the_copy(engine, now, false);
                return None;
            }
            match radio_transmits(rig) {
                Some(false) => {}
                Some(true) => {
                    self.uplink_tone.again_at = now + RIG_PTT_POLL_MS;
                    return None;
                }
                None => {
                    self.missed_the_copy(engine, now, false);
                    return None;
                }
            }
        }
        if self.tone_refused() && !self.uplink_tone.overwritten {
            self.leave_the_tone_to_the_operator(engine);
            return None;
        }
        self.uplink_tone.uplink_first &= lost;
        let owed_hz = self.uplink_tone.written_hz;
        let mut eng = self.engine_for_split(engine)?;
        // Let go, or its split switched off: nothing to ask for, and so nothing to lock for.
        // ⛔ But let go with the uplink still lost, the lock it left would stand: VFO B gets that uplink,
        // as a split like any other, and is as the pass would have left it.
        // Not where the operator has since asked for another split, or for none.
        let let_go =
            lost && owed_hz != 0 && eng.sat_transponder_held().is_none() && eng.split_unknown();
        if !let_go {
            eng.sat_uplink_on_the_radio(true)?;
        }
        self.uplink_tone.again_at = now + if lost { LOST_AGAIN_MS } else { AGAIN_MS };
        if let_go {
            eng.request_split(Some(owed_hz as f64 / 1e6));
        }
        // ⛔ Asked for by Nexus and not by the pass, it opens nothing where the radio does not answer.
        (self.uplink_tone.overwritten, self.uplink_tone.shown) = (true, false);
        eng.rig_split_unknown();
        eng.ask_for_the_sat_uplink(true);
        if eng.vfo_a_is_selected() {
            return eng.take_split_request();
        }
        None
    }

    /// Between split on and the split's frequency: copy VFO A, with the bird's mode and tone in it, to
    /// VFO B, with the uplink `tx_hz` in the same write. `true` = done, or maybe done.
    pub(super) fn copy_the_tone_to_the_uplink(
        &mut self,
        engine: &Mutex<Engine>,
        rig: &mut Rig,
        tx_hz: u64,
        now: f64,
    ) -> bool {
        // (A tone not taken yet is still to come: the copy goes out behind it.)
        if !self.uplink_tone.is_due()
            || self.uplink_tone.uplink_first
            || self.repeater_due
            || rig.keyed
        {
            return false;
        }
        {
            let eng = engine_lock(engine);
            if eng.sat_uplink_acked_for(tx_hz).is_none() || !self.may_ask_the_radio(&eng, now) {
                return false;
            }
        }
        let tone = self.cur_fm.2;
        // What the radio refused, FM or the tone, is not in VFO A.
        if !mode_is_fm_family(&self.last_mode) || self.tone_refused() {
            self.leave_the_tone_to_the_operator(engine);
            return false;
        }
        let Some((a, before)) = self.both_vfos(rig) else {
            self.missed_the_copy(engine, now, false);
            return false;
        };
        // VFO B looks as it is to look, with a tone on: the last bird's, for all that shows. Copied
        // once without a tone first, it can only have one again from the copy that brings this one.
        if tone > 0.0 && before.is_set_as(&a) {
            let without = Held { tone: b'0', ..a };
            let went = match radio_transmits(rig) {
                Some(true) => return false,
                Some(false) if rig.write_tone(0.0).is_ok() => {
                    self.copy_once(engine, rig, tx_hz, &without)
                }
                _ => Went::Nowhere,
            };
            let back = rig.connection_open() && rig.write_tone(tone).is_ok();
            if !back {
                self.uplink_tone.on_receive = OnReceive::NotKnown;
            }
            if went != Went::Shown || !back {
                return self.not_shown(engine, now, went);
            }
        }
        let went = self.copy_once(engine, rig, tx_hz, &a);
        if went != Went::Shown {
            return self.not_shown(engine, now, went);
        }
        self.uplink_tone.settled = self.uplink_tone.wanted;
        self.uplink_tone.copied = true;
        self.uplink_tone.tries = 0;
        self.uplink_tone.proven = self.uplink_tone.wanted.map(|on| (on, self.cur_dial));
        self.uplink_tone.on_receive = self.uplink_tone.off_due();
        if self.uplink_tone.by_hand.take().is_some() {
            let note = (tone > 0.0).then(|| sat_split_tone_note(tone));
            engine_lock(engine).set_sat_tone_note(note);
        }
        true
    }

    /// May the radio be asked for a copy now? With nothing keyed that a copy would move
    /// ([`Self::may_move_the_vfo`]), and ⛔ with no voice memory of the radio's just started: a question
    /// left unanswered holds the line, and the memory's stop with it, while it goes on.
    fn may_ask_the_radio(&self, eng: &Engine, now: f64) -> bool {
        self.may_move_the_vfo(eng, now) && !self.voice_mem_just_played()
    }

    fn voice_mem_just_played(&self) -> bool {
        self.voice_mem_played
            .is_some_and(|at| at.elapsed() < VOICE_MEM_SEEN_WITHIN)
    }

    /// What VFO A holds, with the bird's tone on it, and VFO B. ⛔ On a memory channel `IF;` tells of that
    /// one, and `AB;` copies VFO A all the same: no answer.
    fn both_vfos(&self, rig: &mut Rig) -> Option<(Held, Held)> {
        let toned = self.cur_fm.2 > 0.0;
        let a = Held::read(rig, "IF;").filter(|a| a.vfo && (a.tone != b'0') == toned)?;
        Some((a, Held::read(rig, "OI;")?))
    }

    /// One copy of VFO A to VFO B, with the uplink behind it, and does VFO B look like `a` then?
    fn copy_once(&mut self, engine: &Mutex<Engine>, rig: &mut Rig, tx_hz: u64, a: &Held) -> Went {
        // ⭐ `AB;` names both its VFOs: whichever Nexus or Hamlib takes for selected, A goes to B.
        match radio_transmits(rig) {
            Some(false) => {}
            Some(true) => return Went::NotIntoAKey,
            None => return Went::Nowhere,
        }
        // ⛔ Unanswered, it may have been done all the same.
        (self.uplink_tone.overwritten, self.uplink_tone.shown) = (true, false);
        engine_lock(engine).rig_split_unknown();
        let taken = rig.send_raw_set(&format!("AB;FB{tx_hz:09};"));
        // (A `?;` to the copy itself may come in as the first answer.)
        let b = Held::read(rig, "OI;").or_else(|| {
            let open = rig.connection_open();
            open.then(|| Held::read(rig, "OI;")).flatten()
        });
        self.uplink_tone.shown = b.is_some_and(|b| b.hz == tx_hz);
        self.uplink_tone.tone_on_b = b.is_some_and(|b| b.tone != b'0');
        match b {
            Some(b) if taken && b.is_set_as(a) => Went::Shown,
            Some(_) if taken => Went::Refused,
            _ => Went::Unanswered,
        }
    }

    /// No copy, or none the radio shows on VFO B. `true`: VFO B may have been overwritten.
    fn not_shown(&mut self, engine: &Mutex<Engine>, now: f64, went: Went) -> bool {
        if went != Went::NotIntoAKey {
            self.missed_the_copy(engine, now, went == Went::Refused);
        }
        self.uplink_tone.overwritten
    }

    /// The copy did not go out, or the radio does not show it on VFO B (`said`: it answered so).
    fn missed_the_copy(&mut self, engine: &Mutex<Engine>, now: f64, said: bool) {
        if self.uplink_tone.missed(now) {
            self.uplink_tone.no_copy = said;
            self.leave_the_tone_to_the_operator(engine);
        }
    }

    /// The split's frequency. Behind a copy that the radio did not show with the uplink on it, past
    /// Hamlib's own note of VFO B (the module header).
    ///
    /// `S 1` was answered just before, so a connection gone by now went with a question the radio did
    /// not answer: nothing gets through until rigctld lets go of the line. As an uplink lost behind a
    /// copy, then: locked, and asked for again.
    pub(super) fn write_split_freq(
        &mut self,
        engine: &Mutex<Engine>,
        rig: &mut Rig,
        tx_hz: u64,
        now: f64,
    ) -> std::io::Result<()> {
        self.uplink_tone.written_hz = tx_hz;
        if rig.has_control() && !rig.connection_open() {
            (self.uplink_tone.overwritten, self.uplink_tone.shown) = (true, false);
            self.uplink_tone.uplink_first = true;
            self.uplink_tone.again_at = now + LOST_AGAIN_MS;
            engine_lock(engine).rig_split_unknown();
            return Err(std::io::ErrorKind::TimedOut.into());
        }
        if self.uplink_tone.overwritten && !std::mem::take(&mut self.uplink_tone.shown) {
            rig.set_split_freq(tx_hz + OFF_HZ)?;
        }
        rig.set_split_freq(tx_hz)?;
        self.uplink_tone.overwritten = false;
        Ok(())
    }

    /// The TX VFO's mode was written, with `sent` its answer. Some drivers copy A to B themselves for
    /// it, and put VFO B's frequency back: `copied` = behind our own copy, so that A still has its
    /// tone. Unanswered then, neither the tone nor the uplink is known: `true` = locked again.
    pub(super) fn uplink_mode_written(
        &mut self,
        engine: &Mutex<Engine>,
        copied: bool,
        sent: &std::io::Result<()>,
        now: f64,
    ) -> bool {
        if !copied {
            if self.uplink_tone.on_receive == OnReceive::Off {
                self.uplink_tone.forget();
            }
            return false;
        }
        if !sent.as_ref().is_err_and(is_link_fault) {
            return false;
        }
        self.uplink_tone.overwritten = true;
        self.uplink_tone.on_receive = OnReceive::Off;
        self.uplink_tone.forget();
        self.uplink_tone.again_at = now + AGAIN_MS;
        engine_lock(engine).rig_split_unknown();
        true
    }

    /// The uplink stands with its tone: switch it off on the receive VFO, where that is due.
    pub(super) fn take_the_tone_off_receive(&mut self, rig: &mut Rig, now: f64) {
        let OnReceive::OffDue(missed) = self.uplink_tone.on_receive else {
            return;
        };
        // ⛔ Not for a correction in an over: unanswered, the question would hold up the unkey.
        if rig.keyed || self.voice_mem_just_played() {
            return;
        }
        let keyed = radio_transmits(rig);
        if keyed == Some(true) {
            self.uplink_tone.again_at = now + RIG_PTT_POLL_MS;
            return;
        }
        let taken = keyed.is_some() && rig.write_tone(0.0).is_ok();
        self.uplink_tone.on_receive = if taken || missed + 1 >= TRIES {
            OnReceive::Off
        } else {
            self.uplink_tone.again_at = now + AGAIN_MS;
            OnReceive::OffDue(missed + 1)
        };
    }

    /// The uplink VFO's tone is not Nexus's to set here: say so, and hold nothing up.
    fn leave_the_tone_to_the_operator(&mut self, engine: &Mutex<Engine>) {
        self.uplink_tone.settled = self.uplink_tone.wanted;
        self.uplink_tone.copied = false;
        self.uplink_tone.tries = 0;
        if self.cur_fm.2 == 0.0 && self.uplink_tone.tone_on_b {
            engine_lock(engine).set_sat_tone_note(Some(SAT_SPLIT_TONE_OFF.to_string()));
        }
        self.say_the_tone_is_set_by_hand(engine);
    }

    /// The uplink went out on a radio that is not copied, or is on the Sub: its tone did not.
    pub(super) fn say_what_the_uplink_did_not_get(&mut self, engine: &Mutex<Engine>) {
        if self.split_on_sub || self.copies_to_the_uplink() == Some(false) {
            self.say_the_tone_is_set_by_hand(engine);
        }
    }

    /// Nothing to say of a bird without a tone, but that the last one's went off
    /// ([`sat_split_tone_note`]).
    fn say_the_tone_is_set_by_hand(&mut self, engine: &Mutex<Engine>) {
        let tone = self.cur_fm.2;
        if tone > 0.0 {
            self.uplink_tone.by_hand = Some(tone);
            let note = SAT_TONE_BY_HAND.replace("{{tone}}", &format!("{tone:.1}"));
            engine_lock(engine).set_sat_tone_note(Some(note));
        }
    }
}
