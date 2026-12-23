//! Which sender a piece of a Tempo line belongs to.
//!
//! A line longer than one frame is sent in pieces, `<letter><piece><of>TEXT`, and a piece carries
//! no callsign. Every station starts at letter A, so the letter cannot tell two senders apart.
//! What can is WHERE a piece is heard: a sender keeps his place, his audio tone and his transmit
//! period, for the whole of a line. A [`Voice`] is one sender at one place, with the lines he has
//! begun; a piece goes to the voice at its own place.
//!
//! Four rules:
//! - **A line's addressee is settled when the line begins**, by the frame that announced it
//!   (`TO FROM GRID`, sent before the pieces). A "got it" or a CQ sent in between, by the same
//!   station or another, does not change it.
//! - **Never mix.** When two senders are so near each other that a piece could be either's, it is
//!   kept on its own and joined to nothing. The sender hears no "got it" and repeats the line.
//! - **Two on one tone and period: in step with an announcement, or not at all.** Of two overs in
//!   one slot only one is read, so a station's call can be followed by the other's pieces. When
//!   the other one could have begun in that very slot ([`Voice::could_begin_with`]), a piece
//!   counts only once it has come in step with the same station's call twice.
//! - **Nobody else about: the last station that gave its call.** A piece at a place where nobody
//!   was heard is that station's (it moved its tone or its period) only while no other station
//!   has been heard for [`RECENT`] slots.
//!
//! The timing is that of [`crate::store::StoreForward`]: one frame every second slot, the pieces
//! in order straight after the announcement, and a repeat of the whole line no sooner than
//! [`REPEAT_GAP`] slots after its last frame. A "got it" or a CQ of the sender's own can push the
//! rest back by two slots.

use std::collections::BTreeMap;

use crate::text::{parse_chunk, Incomplete};

/// How far (Hz) a sender may be from where he was last heard and still be the same one. Each over
/// moves his place along, so a slow drift adds up to any distance. The tolerance JS8 messages use.
const PLACE_HZ: f32 = 10.0;
/// Of two voices within [`PLACE_HZ`] of a piece, the nearer one has it for its tone alone only
/// when the other is at least this much further away.
const CLEAR_HZ: f32 = 4.0;
/// A station heard within this many slots may still be sending (4 minutes at TempoFast).
const RECENT: u64 = 60;
/// Slots a sender's own "got it"s and CQs may add between two pieces of a line.
const PUSHED_BACK: u64 = 6;
/// Slots from the last frame of a line to the first of its repeat, at the soonest.
const REPEAT_GAP: u64 = 6;
/// Voices remembered. A chat has a handful; the bound is for a busy FT8 band.
const MAX_VOICES: usize = 64;
/// Whole lines remembered per voice, to know a repeated piece from an unfinished line.
const MAX_WHOLE: usize = 8;

/// Where and when something was heard.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Heard {
    pub freq: f32,
    pub slot: u64,
}

/// One piece of a line, as [`parse_chunk`] reads it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Piece {
    pub id: char,
    pub seq: usize,
    pub tot: usize,
    pub payload: String,
}

impl Piece {
    pub fn read(frame: &str) -> Option<Self> {
        let (id, seq, tot, payload) = parse_chunk(frame)?;
        Some(Self {
            id,
            seq,
            tot,
            payload,
        })
    }
}

/// Another frame heard in the same slot.
#[derive(Debug, Clone)]
pub(crate) struct Beside {
    pub freq: f32,
    /// The call it gave, if any.
    pub from: Option<String>,
    /// The piece it was, if any.
    pub piece: Option<Piece>,
}

/// A line that has fully arrived.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Whole {
    pub from: Option<String>,
    pub to: Option<String>,
    pub id: char,
    pub text: String,
}

/// A line some of whose pieces have arrived.
#[derive(Debug, Clone)]
struct Line {
    id: char,
    tot: usize,
    /// Payload by piece number, with the slot it was heard in.
    parts: BTreeMap<usize, (String, u64)>,
    to: Option<String>,
    /// `to` was read from the announcement, not taken from earlier traffic.
    announced: bool,
    last: u64,
    /// The sender was silent past the end of a repeat of it: he may have restarted since.
    quiet: bool,
    /// Takes no more pieces.
    shut: bool,
}

impl Line {
    fn new(piece: &Piece, slot: u64) -> Self {
        Self {
            id: piece.id,
            tot: piece.tot,
            parts: BTreeMap::from([(piece.seq, (piece.payload.clone(), slot))]),
            to: None,
            announced: false,
            last: slot,
            quiet: false,
            shut: false,
        }
    }

    fn text(&self) -> String {
        let parts: Vec<&str> = self.parts.values().map(|(p, _)| p.as_str()).collect();
        parts.join(" ")
    }

    /// Every piece here is also a piece of `whole`: a repeat of a line already read.
    fn repeats(&self, whole: &Line) -> bool {
        self.id == whole.id
            && self.tot == whole.tot
            && self
                .parts
                .iter()
                .all(|(seq, (p, _))| whole.parts.get(seq).is_some_and(|(w, _)| w == p))
    }
}

/// A run of frames sent one after the other: an announcement and its pieces.
#[derive(Debug, Clone)]
struct Burst {
    /// The slot this run was first heard in.
    start: u64,
    /// The slot of the frame last heard in it.
    at: u64,
    /// The line and piece last heard; `None` while only the announcement was.
    line: Option<(char, usize, usize)>,
    /// Whom the announcement named; `None` when it was not heard.
    to: Option<String>,
}

/// Whether a sender could have sent a piece when it was heard.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Fit {
    /// It is the piece he was due to send.
    Due,
    /// He may have begun again.
    Possible,
    /// He was in the middle of something else.
    No,
}

/// What a sender's lines say of a piece, the strongest last.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Known {
    /// He sent nothing under its letter.
    Nothing,
    /// He sent something else under its letter.
    Differs,
    /// It fills a gap in one of them.
    Gap,
    /// It is in one of them.
    Same,
}

/// One sender at one place.
#[derive(Debug, Clone)]
struct Voice {
    /// `None` for pieces whose sender never gave a call.
    from: Option<String>,
    freq: f32,
    /// The tone he left by a jump of [`CLEAR_HZ`] or more since he last gave his call. A sender
    /// may move; one who is then back where he was is two senders.
    left: Option<f32>,
    /// The slot he was last heard in, and the frame.
    slot: u64,
    said: String,
    burst: Option<Burst>,
    lines: Vec<Line>,
    whole: Vec<Line>,
    /// Nameless, and one of two pieces in one slot at one place: certainly not the only sender.
    beside_another: bool,
    /// The letter of his last piece.
    letter: Option<char>,
    /// Pieces that came in step with his announcement when another could have sent them, each with
    /// the start of that burst.
    once: Vec<(Piece, u64)>,
}

impl Voice {
    fn new(from: Option<String>, heard: Heard) -> Self {
        Self {
            from,
            freq: heard.freq,
            left: None,
            slot: heard.slot,
            said: String::new(),
            burst: None,
            lines: Vec::new(),
            whole: Vec::new(),
            beside_another: false,
            letter: None,
            once: Vec::new(),
        }
    }

    fn is_at(&self, heard: Heard) -> bool {
        self.slot % 2 == heard.slot % 2 && (self.freq - heard.freq).abs() <= PLACE_HZ
    }

    /// He gave his call in one of these frames.
    fn speaks(&self, frames: &[Beside]) -> bool {
        self.from.is_some() && frames.iter().any(|o| o.from == self.from)
    }

    /// The lines still short of a piece. What is left of the repeat of a whole line is none.
    fn open_lines(&self) -> impl Iterator<Item = &Line> {
        self.lines
            .iter()
            .filter(|l| !self.whole.iter().any(|w| l.repeats(w)))
    }

    /// He announced or began a line that did not arrive. A nameless voice counts only when it was
    /// heard beside another sender: alone, it is likely the station whose call comes next.
    fn unfinished(&self) -> bool {
        if self.from.is_none() {
            return self.beside_another;
        }
        let announced = self.burst.as_ref().is_some_and(|b| b.line.is_none());
        announced || self.open_lines().any(|l| !l.shut)
    }

    /// Move to where he has just been heard.
    fn hear(&mut self, heard: Heard, said: &str) {
        // Silent for longer than it takes to end this line and repeat it, he may have restarted
        // (`take` finds out). Shorter, and we may just have been sending ourselves, deaf to him.
        let silent = heard.slot.saturating_sub(self.slot);
        let last = self.burst.as_ref().and_then(|b| b.line);
        for l in &mut self.lines {
            let left = match last {
                Some((id, tot, seq)) if (id, tot) == (l.id, l.tot) => tot - seq,
                _ => l.tot,
            };
            l.quiet |= silent > 2 * (left + l.tot) as u64 + REPEAT_GAP;
        }
        if (heard.freq - self.freq).abs() >= CLEAR_HZ {
            self.left = Some(self.freq);
        }
        self.freq = heard.freq;
        self.slot = heard.slot;
        self.said = said.to_string();
    }

    fn fit(&self, piece: &Piece, slot: u64) -> Fit {
        let Some(burst) = &self.burst else {
            return Fit::Possible;
        };
        let waited = slot.saturating_sub(burst.at);
        let after = |frames: usize| 2 * frames as u64;
        // The next piece of what he was sending, or something else.
        let due = match burst.line {
            None => after(piece.seq),
            Some((id, tot, seq)) if (id, tot) == (piece.id, piece.tot) && piece.seq > seq => {
                after(piece.seq - seq)
            }
            Some((id, tot, seq)) => {
                // The rest of his line comes first, and before a repeat of it a pause.
                let repeat = (id, tot) == (piece.id, piece.tot);
                let gap = if repeat { REPEAT_GAP } else { 0 };
                let soonest = after(tot - seq) + gap + after(piece.seq);
                return if waited < soonest {
                    Fit::No
                } else {
                    Fit::Possible
                };
            }
        };
        if waited > due + PUSHED_BACK {
            Fit::Possible
        } else if waited >= due && waited.is_multiple_of(2) {
            Fit::Due
        } else {
            Fit::No
        }
    }

    /// The start of his burst, when its announcement was heard and this piece is exactly the next
    /// of it, those not heard counted.
    fn in_step(&self, piece: &Piece, slot: u64) -> Option<u64> {
        let burst = self.burst.as_ref().filter(|b| b.to.is_some())?;
        let sent = match burst.line {
            None => 0,
            Some((id, tot, seq)) if (id, tot) == (piece.id, piece.tot) => seq,
            Some(_) => return None,
        };
        let next = piece.seq > sent && slot == burst.at + 2 * (piece.seq - sent) as u64;
        next.then_some(burst.start)
    }

    /// What his lines of the last [`RECENT`] slots say of a piece.
    fn knows(&self, piece: &Piece, slot: u64) -> Known {
        let lines = self.lines.iter().filter(|l| !l.shut).chain(&self.whole);
        let of_letter = lines.filter(|l| l.id == piece.id && slot.saturating_sub(l.last) <= RECENT);
        let said = |l: &Line| match l.parts.get(&piece.seq) {
            _ if l.tot != piece.tot => Known::Differs,
            None => Known::Gap,
            Some((p, _)) if *p == piece.payload => Known::Same,
            Some(_) => Known::Differs,
        };
        of_letter.map(said).max().unwrap_or(Known::Nothing)
    }

    /// He could have begun a burst with this piece in slot `start`, in which another station
    /// called: his own call was not heard then.
    fn could_begin_with(&self, piece: &Piece, start: u64, slot: u64) -> bool {
        if self.from.is_none() {
            return self.beside_another;
        }
        let known = self.knows(piece, slot);
        if known == Known::Differs {
            return false;
        }
        let Some(burst) = &self.burst else {
            return true;
        };
        // The slots he had been silent for, by what was heard of his last burst.
        let left = burst.line.map_or(0, |(_, tot, seq)| tot - seq);
        let silent = start.saturating_sub(burst.at + 2 * left as u64);
        match known {
            Known::Same => return true,
            Known::Gap => return silent > 2,
            _ => {}
        }
        // His next line may come at any time. Two who sent at once repeat at once, just when the
        // pause is over; later it takes a line he still has to repeat.
        let next = |l: char| piece.id as u8 == if l == 'Z' { b'A' } else { l as u8 + 1 };
        self.letter.is_none_or(next)
            || silent == REPEAT_GAP
            || silent > REPEAT_GAP && self.unfinished()
    }

    /// Take a piece; the line, once it is whole. `guess` is whom he was last known to be writing
    /// to, for a line whose announcement was not heard.
    fn take(&mut self, piece: &Piece, heard: Heard, guess: Option<&str>) -> Option<Whole> {
        let slot = heard.slot;
        self.letter = Some(piece.id);
        let goes_on = self.fit(piece, slot) == Fit::Due;
        match &mut self.burst {
            Some(b) if goes_on => b.at = slot,
            b => {
                *b = Some(Burst {
                    start: slot,
                    at: slot,
                    line: None,
                    to: None,
                })
            }
        }
        let burst = self.burst.as_mut()?;
        burst.line = Some((piece.id, piece.tot, piece.seq));
        let (start, named) = (burst.start, burst.to.clone());

        // A program that restarts begins at letter A: pieces from before the silence are not joined
        // to pieces after it.
        if piece.id == 'A' {
            for l in &mut self.lines {
                l.shut |= l.quiet;
            }
        }
        let known = self.lines.iter().position(|l| {
            !l.shut
                && l.id == piece.id
                && l.tot == piece.tot
                && !(l.announced && named.is_some() && l.to != named)
        });
        let i = known.unwrap_or_else(|| {
            self.lines.push(Line::new(piece, slot));
            self.lines.len() - 1
        });
        let line = &mut self.lines[i];
        // Another text under the same letter is a new line: only what this burst brought is of it.
        if line
            .parts
            .get(&piece.seq)
            .is_some_and(|(p, _)| *p != piece.payload)
        {
            line.parts.retain(|_, (_, at)| *at >= start);
        }
        line.parts.insert(piece.seq, (piece.payload.clone(), slot));
        line.last = slot;
        if named.is_some() {
            line.to = named;
            line.announced = true;
        } else if !line.announced {
            line.to = guess.map(str::to_string);
        }
        if line.parts.len() < line.tot {
            return None;
        }
        let line = self.lines.remove(i);
        let whole = Whole {
            from: self.from.clone(),
            to: line.to.clone(),
            id: line.id,
            text: line.text(),
        };
        if self.whole.len() == MAX_WHOLE {
            self.whole.remove(0);
        }
        self.whole.push(line);
        Some(whole)
    }
}

/// Everybody heard, and the lines they have begun.
#[derive(Debug, Default)]
pub(crate) struct Voices {
    voices: Vec<Voice>,
    /// Pieces that could have been either of two senders'. Never joined to anything.
    unsure: Vec<(Heard, Line)>,
    /// The latest slot heard.
    now: u64,
}

impl Voices {
    /// The slot count belongs to one mode. A change to a longer period starts it far lower, and
    /// no place or time from before means anything then.
    fn tick(&mut self, slot: u64) {
        if slot + RECENT < self.now {
            self.voices.clear();
            self.unsure.clear();
            self.now = slot;
        }
        self.now = self.now.max(slot);
    }

    /// `call` gave its callsign in a standard frame. `to` is whom the frame announces a line to:
    /// `None` for a CQ, a roger or a 73, which leave a line being sent as it was.
    pub fn named(&mut self, call: &str, to: Option<&str>, heard: Heard, said: &str) {
        self.tick(heard.slot);
        let i = match self
            .voices
            .iter()
            .position(|v| v.from.as_deref() == Some(call))
        {
            Some(i) => i,
            None => self.add(Voice::new(Some(call.to_string()), heard)),
        };
        let v = &mut self.voices[i];
        let again = v.slot == heard.slot && v.said == said;
        v.hear(heard, said);
        v.left = None;
        match (to, &mut v.burst) {
            (Some(to), burst) => {
                *burst = Some(Burst {
                    start: heard.slot,
                    at: heard.slot,
                    line: None,
                    to: Some(to.to_string()),
                })
            }
            (None, Some(burst)) if !again => burst.at += 2,
            _ => {}
        }
    }

    /// A piece was heard. `last_named` is the station that last gave its call, anywhere, and whom
    /// it addressed; `beside` is what else was heard in the same slot.
    pub fn piece(
        &mut self,
        piece: &Piece,
        heard: Heard,
        said: &str,
        last_named: (Option<&str>, Option<&str>),
        beside: &[Beside],
    ) -> Option<Whole> {
        self.tick(heard.slot);
        let decoded_twice = self
            .voices
            .iter()
            .any(|v| v.is_at(heard) && v.slot == heard.slot && v.said == said);
        if decoded_twice {
            return None;
        }
        self.part(heard, beside);
        let i = match self.sender_at(piece, heard, beside) {
            Ok(Some(i)) => i,
            Ok(None) => match self.moved_here(piece, heard, last_named.0, beside) {
                Some(i) => i,
                None => {
                    let mut unknown = Voice::new(None, heard);
                    unknown.beside_another = beside
                        .iter()
                        .any(|o| o.from.is_none() && (o.freq - heard.freq).abs() < CLEAR_HZ);
                    self.add(unknown)
                }
            },
            Err(Unsure::Perhaps(i, start)) => {
                if !self.heard_twice(i, piece, start, heard) {
                    return self.keep_apart(piece, heard);
                }
                i
            }
            Err(unsure) => {
                if unsure == Unsure::Another {
                    // What comes next at this place may be the other one's as well.
                    let mut other = Voice::new(None, heard);
                    other.beside_another = true;
                    other.burst = Some(Burst {
                        start: heard.slot,
                        at: heard.slot,
                        line: Some((piece.id, piece.tot, piece.seq)),
                        to: None,
                    });
                    self.voices
                        .retain(|v| v.from.is_some() || v.slot != heard.slot || !v.is_at(heard));
                    self.add(other);
                }
                return self.keep_apart(piece, heard);
            }
        };
        let v = &mut self.voices[i];
        let guess = match (&v.from, last_named) {
            (Some(from), (Some(last), to)) if from == last => to,
            _ => None,
        };
        v.hear(heard, said);
        let whole = v.take(piece, heard, guess)?;
        self.forget_copies(i, heard);
        Some(whole)
    }

    /// A sender seemed to move, and now a piece, this one or another in the slot, is back at the
    /// tone he left: that was somebody else. He is where he was, and what the two of them sent is
    /// joined to nothing more.
    fn part(&mut self, heard: Heard, beside: &[Beside]) {
        for v in &mut self.voices {
            let same_period = v.slot % 2 == heard.slot % 2 && v.slot != heard.slot;
            let Some(left) = v.left.filter(|_| same_period) else {
                continue;
            };
            let back = |f: f32| {
                let off = (left - f).abs();
                off <= PLACE_HZ && off + CLEAR_HZ <= (v.freq - f).abs()
            };
            if back(heard.freq) || beside.iter().any(|o| o.from.is_none() && back(o.freq)) {
                v.freq = left;
                v.left = None;
                v.burst = None;
                for l in &mut v.lines {
                    l.shut = true;
                }
            }
        }
    }

    /// The voice at this place whose piece it is: `Ok(None)` when nobody there could have sent it.
    fn sender_at(
        &self,
        piece: &Piece,
        heard: Heard,
        beside: &[Beside],
    ) -> Result<Option<usize>, Unsure> {
        let off = |i: &usize| (self.voices[*i].freq - heard.freq).abs();
        let mut here: Vec<usize> = (0..self.voices.len())
            .filter(|&i| self.voices[i].is_at(heard) && self.voices[i].slot != heard.slot)
            .filter(|&i| !self.voices[i].speaks(beside))
            // Another piece in this slot is clearly nearer to him: that one is his.
            .filter(|&i| {
                let nearer =
                    |o: &Beside| (o.freq - self.voices[i].freq).abs() + CLEAR_HZ <= off(&i);
                !beside.iter().any(|o| o.from.is_none() && nearer(o))
            })
            .collect();
        let nearest = here.iter().map(off).fold(f32::MAX, f32::min);
        here.retain(|i| off(i) < nearest + CLEAR_HZ);

        let with = |want: Fit| -> Vec<usize> {
            here.iter()
                .copied()
                .filter(|&i| self.voices[i].fit(piece, heard.slot) == want)
                .collect()
        };
        // Another station was heard here not long ago.
        let other = |&i: &usize| {
            let v = &self.voices[i];
            (v.from.is_some() || v.beside_another) && self.recent(i, heard.slot)
        };
        let near = |i: &usize| self.voices[*i].is_at(heard) && off(i) < nearest + CLEAR_HZ;
        let about: Vec<usize> = (0..self.voices.len()).filter(near).filter(other).collect();
        if about.len() > 1 {
            let in_step = |&i: &usize| Some((i, self.voices[i].in_step(piece, heard.slot)?));
            let begun: Vec<(usize, u64)> = here.iter().filter_map(in_step).collect();
            let [(i, start)] = begun[..] else {
                return Err(Unsure::Which);
            };
            if self.rival_beside(i, heard, beside) {
                return Err(Unsure::Another);
            }
            let me = &self.voices[i];
            let skips = |l: char| (piece.id as u8 + 26 - l as u8) % 26 > 1;
            let doubt = me.knows(piece, heard.slot) == Known::Differs
                || me.letter.is_some_and(skips)
                || here.iter().any(|&j| {
                    let v = &self.voices[j];
                    j != i
                        && v.fit(piece, heard.slot) != Fit::No
                        && self.recent(j, heard.slot)
                        && v.could_begin_with(piece, start, heard.slot)
                });
            return if doubt {
                Err(Unsure::Perhaps(i, start))
            } else {
                Ok(Some(i))
            };
        }

        let due = with(Fit::Due);
        let mut possible = with(Fit::Possible);
        // A nameless voice at a station's own place is most likely that station, its call missed.
        let named = |i: &usize| self.voices[*i].from.is_some();
        if possible.iter().any(named) {
            possible.retain(|i| named(i) || self.voices[*i].beside_another);
        }
        let recent = || possible.iter().filter(|&&i| self.recent(i, heard.slot));
        // One who has not finished what he began may be trying again.
        let trying = || recent().any(|&i| self.voices[i].unfinished());
        let i = match (&due[..], recent().count()) {
            ([i], _) if !trying() => *i,
            ([], 1) => *recent().next().ok_or(Unsure::Which)?,
            ([], 0) => match possible.iter().max_by_key(|&&i| self.voices[i].slot) {
                Some(i) => *i,
                None => return Ok(None),
            },
            _ => return Err(Unsure::Which),
        };
        if self.rival_beside(i, heard, beside) {
            return Err(Unsure::Another);
        }
        // What contradicts his own line is another's, unless he has just called. (A program that
        // restarts begins at letter A again.)
        let me = &self.voices[i];
        let differs = piece.id != 'A' && me.knows(piece, heard.slot) == Known::Differs;
        if differs && me.in_step(piece, heard.slot).is_none() {
            return Err(Unsure::Which);
        }
        Ok(Some(i))
    }

    /// Another piece in this slot is as near to voice `i`, and is not clearly anybody else's.
    fn rival_beside(&self, i: usize, heard: Heard, beside: &[Beside]) -> bool {
        let off = (self.voices[i].freq - heard.freq).abs();
        let his = |o: &Beside| {
            let could = |p| self.voices[i].fit(p, heard.slot) != Fit::No;
            o.from.is_none() && o.piece.as_ref().is_none_or(could)
        };
        beside.iter().filter(|o| his(o)).any(|o| {
            let to = |v: &Voice| (o.freq - v.freq).abs();
            let far = to(&self.voices[i]);
            let elsewhere = |v: &Voice| v.slot % 2 == heard.slot % 2 && to(v) + CLEAR_HZ <= far;
            far < off + CLEAR_HZ && !self.voices.iter().any(elsewhere)
        })
    }

    /// A piece in step with voice `i`, whose burst began in slot `start`, that another could have
    /// sent. Whether it had come so before, in another burst of his and in none of anybody else's.
    fn heard_twice(&mut self, i: usize, piece: &Piece, start: u64, heard: Heard) -> bool {
        let others = |(j, v): (usize, &Voice)| {
            let once = v.once.iter().any(|(p, _)| p == piece);
            j != i && v.is_at(heard) && (once || v.knows(piece, heard.slot) == Known::Same)
        };
        let elsewhere = self.voices.iter().enumerate().any(others);
        let v = &mut self.voices[i];
        v.once
            .retain(|(_, at)| heard.slot.saturating_sub(*at) <= RECENT);
        if !elsewhere && v.once.iter().any(|(p, at)| p == piece && *at != start) {
            return true;
        }
        v.once.push((piece.clone(), start));
        if let Some(b) = &mut v.burst {
            b.at = heard.slot;
            b.line = Some((piece.id, piece.tot, piece.seq));
        }
        false
    }

    /// Nobody was heard at this place: the station that last gave its call, if it is alone and
    /// could have moved here.
    fn moved_here(
        &mut self,
        piece: &Piece,
        heard: Heard,
        last_named: Option<&str>,
        beside: &[Beside],
    ) -> Option<usize> {
        let call = last_named?;
        let at = |v: &Voice| v.from.as_deref() == Some(call);
        let alone = beside.iter().all(|o| o.from.is_some())
            && (0..self.voices.len()).all(|i| at(&self.voices[i]) || !self.recent(i, heard.slot));
        if !alone {
            return None;
        }
        let Some(i) = self.voices.iter().position(at) else {
            return Some(self.add(Voice::new(Some(call.to_string()), heard)));
        };
        let v = &self.voices[i];
        // One station sends one frame a slot: heard at his own place now, he is not here too.
        let elsewhere = v.slot == heard.slot || v.speaks(beside);
        let could = !v.is_at(heard) && !elsewhere && v.fit(piece, heard.slot) != Fit::No;
        could.then_some(i)
    }

    fn recent(&self, i: usize, slot: u64) -> bool {
        slot.saturating_sub(self.voices[i].slot) <= RECENT
    }

    fn add(&mut self, voice: Voice) -> usize {
        if self.voices.len() == MAX_VOICES {
            let oldest = (0..MAX_VOICES)
                .min_by_key(|&i| (!self.voices[i].lines.is_empty(), self.voices[i].slot));
            if let Some(i) = oldest {
                self.voices.remove(i);
            }
        }
        self.voices.push(voice);
        self.voices.len() - 1
    }

    /// A piece that could be either of two senders'. One that is a whole line by itself is given
    /// out with no sender; any other waits, alone, to be reported as unfinished.
    fn keep_apart(&mut self, piece: &Piece, heard: Heard) -> Option<Whole> {
        let line = Line::new(piece, heard.slot);
        if piece.tot == 1 {
            return Some(Whole {
                from: None,
                to: None,
                id: piece.id,
                text: line.text(),
            });
        }
        self.unsure.retain(|(_, l)| !l.repeats(&line));
        self.unsure.push((heard, line));
        None
    }

    /// Voice `i` has just finished a line: what was heard of it at his place under no name, or
    /// kept apart, is no unfinished line any more.
    fn forget_copies(&mut self, i: usize, heard: Heard) {
        let Some(whole) = self.voices[i].whole.last().cloned() else {
            return;
        };
        let same_place =
            |h: Heard| h.slot % 2 == heard.slot % 2 && (h.freq - heard.freq).abs() <= PLACE_HZ;
        self.unsure
            .retain(|(h, l)| !(same_place(*h) && l.repeats(&whole)));
        for v in self.voices.iter_mut().filter(|v| v.from.is_none()) {
            if v.is_at(heard) {
                v.lines.retain(|l| !l.repeats(&whole));
            }
        }
    }

    /// Give up on the lines whose newest piece is more than `max_age` slots old, each with whom it
    /// was for. What is left of the repeat of a line already read is dropped without a word.
    pub fn age_out(&mut self, now: u64, max_age: u64) -> Vec<(Option<String>, Incomplete)> {
        let old = |l: &Line| now.saturating_sub(l.last) > max_age;
        let mut out = Vec::new();
        for v in &mut self.voices {
            let (gone, kept) = std::mem::take(&mut v.lines).into_iter().partition(old);
            v.lines = kept;
            let gone: Vec<Line> = gone;
            for l in gone
                .iter()
                .filter(|l| !v.whole.iter().any(|w| l.repeats(w)))
            {
                out.push((l.to.clone(), incomplete(v.from.as_deref(), l)));
            }
        }
        for (_, l) in self.unsure.iter().filter(|(_, l)| old(l)) {
            out.push((None, incomplete(None, l)));
        }
        self.unsure.retain(|(_, l)| !old(l));
        out
    }

    /// The lines still arriving, the one with the newest piece first.
    pub fn pending(&self) -> Vec<Incomplete> {
        let named = self.voices.iter().flat_map(|v| {
            v.open_lines()
                .map(|l| (l.last, incomplete(v.from.as_deref(), l)))
        });
        let unsure = self
            .unsure
            .iter()
            .map(|(_, l)| (l.last, incomplete(None, l)));
        let mut all: Vec<_> = named.chain(unsure).collect();
        all.sort_by_key(|(last, _)| std::cmp::Reverse(*last));
        all.into_iter().map(|(_, i)| i).collect()
    }
}

/// A piece could be either of two senders'.
#[derive(Debug, PartialEq, Eq)]
enum Unsure {
    /// Both were heard before.
    Which,
    /// In step with this voice's burst, which began in this slot; but another heard before could
    /// have begun with him.
    Perhaps(usize, u64),
    /// One was not: there are two pieces here in one slot, and one sender.
    Another,
}

fn incomplete(from: Option<&str>, l: &Line) -> Incomplete {
    Incomplete {
        from: from.unwrap_or_default().to_string(),
        id: l.id,
        have: l.parts.len(),
        tot: l.tot,
        text: l.text(),
    }
}
