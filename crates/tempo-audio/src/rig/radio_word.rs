//! THE RADIO'S OWN WORD: where would it transmit now, is it keyed, where is its dial. Three questions
//! an Icom answers itself on its CI-V bus, each time they are asked.
//!
//! Hamlib answers `f`, `t` and `s` from a note of its own that is up to a second or more old, and
//! nothing in rigctld's protocol says where the radio would transmit. So the questions go to the radio
//! raw: as rigctld's `\send_raw`, or on Nexus's own CI-V daemon.
//!
//! ⛔ THEY ONLY ASK. `1C 03`, `1C 00` and `25 00` carry no value, and the commands that key or tune
//! (`1C 00 01`, `25 00 <dial>`) are these with one. Icom's guides call `1C 03` "Read the transmit
//! frequency" and have no form that sets it (IC-7300 full manual p. 19-9, IC-7300MK2, IC-9700 and IC-905
//! CI-V guides, IC-7850/7851 manual p. 18-10). A radio without it answers `FA`. Only the radios of
//! [`civ_address`] are asked, and through rigctld only where Nexus has asked it which radio it serves
//! ([`Rig::radio_asked`]): these bytes are for an Icom, and another make's radio could take them for
//! something else.
//!
//! ⛔ NOTHING IS LEFT BEHIND IN RIGCTLD. `\send_raw` hands back the first frame that comes, and that may
//! be another one: the radio tells its dial by itself while the knob turns, and some cables give the
//! question back. The answer behind it then stays in Hamlib's buffer and is taken for the answer to its
//! next command: measured on 4.6.5 and 4.7.1, the `T 1` after it failed on a radio that had keyed. So
//! rigctld is cleared of it before anything else goes out ([`Rig::ask_through_rigctld`]). It is not made
//! to wait for more than comes: after a wait in vain rigctld closes the radio's port and opens it again a
//! second later, and a port that opens can key a radio set to be keyed by it (USB SEND).

use super::Rig;
use crate::civ::broker::CivBackend;
use crate::civ::engine::CivError;
use crate::civ::frame::{bcd_to_freq, Frame, END};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// The controller address the raw questions come from: not Hamlib's (`E0`), so that neither takes an
/// answer for the other's. wfview's own by default, on the same radios.
const ASKER: u8 = 0xE1;

/// How often a question may go unanswered before it is not asked again on this connection.
const MOST_UNANSWERED: u8 = 4;

/// How long rigctld holds the line for a silent Icom: a second for the answer (`.timeout` of each radio of
/// [`civ_address`] in Hamlib 4.7.1), then it closes the port, waits another and opens it (`rigctld.c`).
const RIGCTLD_REOPENS: Duration = Duration::from_millis(2_300);

/// On the own daemon, how long an answer may still come late.
const LATE_ANSWER: Duration = Duration::from_millis(1_000);

/// An answer is in this long after its question, with the frame that came ahead of it.
const ANSWER_IS_IN: Duration = Duration::from_millis(50);

/// The CI-V address (Icom's default) of a radio that says where it transmits: every one Hamlib 4.7.1
/// asks for it without trying first (`x1cx03_always`).
fn civ_address(hamlib_model: u32) -> Option<u8> {
    Some(match hamlib_model {
        3073 => 0x94, // IC-7300
        3075 => 0x8E, // IC-7850/7851
        3078 => 0x98, // IC-7610
        3081 => 0xA2, // IC-9700
        3085 => 0xA4, // IC-705
        3090 => 0xAC, // IC-905
        3092 => 0xB2, // IC-7760
        3094 => 0xB6, // IC-7300MK2
        _ => return None,
    })
}

/// One question: its command and sub command, and how many bytes the radio's answer has behind them.
struct Question {
    number: usize,
    asks: [u8; 2],
    answer: usize,
}

const TX_FREQUENCY: Question = Question {
    number: 0,
    asks: [0x1C, 0x03],
    answer: 5,
};
const PTT: Question = Question {
    number: 1,
    asks: [0x1C, 0x00],
    answer: 1,
};
/// The selected VFO's dial; on a radio with two receivers, Main's.
const DIAL: Question = Question {
    number: 2,
    asks: [0x25, 0x00],
    answer: 5,
};

/// What the answers to a question were so far, on this connection.
#[derive(Clone, Copy, Default)]
struct Asked {
    /// The radio has answered it: a refusal since (a blank memory) is an answer too.
    known: bool,
    /// Not answered, this many times in a row.
    unanswered: u8,
}

/// The state of it on a [`Rig`].
#[derive(Default)]
pub(crate) struct RadioWord {
    /// Nexus's own CI-V daemon, where that drives the radio.
    own: Option<Arc<CivBackend>>,
    asked: [Asked; 3],
    /// This cable gives the question back: not asked through rigctld again.
    echoes: bool,
    /// The own daemon's radio left one unanswered: until then a late answer may still come.
    quiet_until: Option<Instant>,
}

/// What came of a question.
enum Said {
    Answer(Vec<u8>),
    /// The radio is there, and gave none: it refused, or other frames came each time.
    NoValue,
    Nothing,
}

/// The frequency in an answer: ten digits, or twelve from an IC-905 on 10 GHz. `None` for anything that
/// is not digits (a blank memory answers `FF`) and for 0.
fn hz_in(data: &[u8]) -> Option<u64> {
    let digits = data.iter().all(|b| b >> 4 <= 9 && b & 0x0F <= 9);
    (matches!(data.len(), 5 | 6) && digits)
        .then(|| bcd_to_freq(data))
        .filter(|hz| *hz > 0)
}

/// The bytes of a `\send_raw` answer.
fn raw_bytes(reply: &str) -> Option<Vec<u8>> {
    let line = reply
        .lines()
        .find_map(|l| l.trim().strip_prefix("Send raw answer:"))?;
    line.split_whitespace()
        .map(|b| u8::from_str_radix(b.strip_prefix("0x")?, 16).ok())
        .collect()
}

impl Rig {
    /// Where the radio would transmit if it were keyed now, Hz, as it says itself (`1C 03`): SPLIT, the
    /// VFO selected at the radio and satellite mode are all in it. `None` = it did not say.
    pub fn says_tx_hz(&mut self) -> Option<u64> {
        self.ask_the_radio(&TX_FREQUENCY, hz_in)
    }

    /// Is the radio keyed, by its own word of now (`1C 00`)? `None` = it did not say.
    pub fn fresh_ptt(&mut self) -> Option<bool> {
        self.ask_the_radio(&PTT, |data| match data {
            [0] => Some(false),
            [1] => Some(true),
            _ => None,
        })
    }

    /// The dial the radio receives on, Hz, by its own word of now (`25 00`). `None` = it did not say.
    pub fn fresh_dial(&mut self) -> Option<u64> {
        self.ask_the_radio(&DIAL, hz_in)
    }

    /// Nexus's own CI-V daemon drives this radio, and carries the questions.
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    pub(crate) fn set_own_civ(&mut self, own: Option<Arc<CivBackend>>) {
        self.word.own = own;
    }

    /// The radio is connected anew: every question may be asked again.
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    pub(crate) fn ask_the_radio_anew(&mut self) {
        let own = self.word.own.take();
        self.word = RadioWord {
            own,
            ..RadioWord::default()
        };
    }

    /// Why this radio is not asked where it transmits, for a tester's log. `None` = it is.
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    pub(crate) fn why_no_tx_word(&self) -> Option<&'static str> {
        if self.word.echoes {
            return Some(
                "the USB port gives each question back. Set CI-V USB Echo Back to OFF at the radio, \
                 or tick Native Icom CI-V, and connect again",
            );
        }
        if self.word.asked[TX_FREQUENCY.number].unanswered >= MOST_UNANSWERED {
            return Some(
                "the radio did not say, four times. Not asked again until CAT connects anew",
            );
        }
        (self.word.own.is_none() && self.rigctld_civ_address().is_none())
            .then_some("this radio, or this way of connecting it, cannot be asked")
    }

    /// TESTS ONLY (`test-util`): ask the rigctld which radio it serves, as the radio loop has it asked.
    #[cfg(feature = "test-util")]
    pub fn ask_which_radio(&mut self) {
        self.radio_asked = Some(u64::MAX);
    }

    /// The radio's CI-V address, where rigctld may be handed bytes for it.
    fn rigctld_civ_address(&self) -> Option<u8> {
        let default = civ_address(self.hamlib_model)?;
        self.radio_asked?;
        Some(self.civ_addr.unwrap_or(default))
    }

    /// Ask one question, and read the answer with `read`. ⛔ Never while Nexus keys, by this rig or by
    /// another program through its own daemon.
    fn ask_the_radio<T>(
        &mut self,
        question: &Question,
        read: impl Fn(&[u8]) -> Option<T>,
    ) -> Option<T> {
        let asked = self.word.asked[question.number];
        if self.keyed
            || self.tx_gate.as_ref().is_some_and(|gate| gate.key_held())
            || asked.unanswered >= MOST_UNANSWERED
        {
            return None;
        }
        let said = if let Some(own) = self.word.own.clone() {
            if self.word.quiet_until.is_some_and(|t| Instant::now() < t) {
                return None;
            }
            match own.ask(question.asks) {
                Ok(data) => Said::Answer(data),
                Err(CivError::Nak) => Said::NoValue,
                Err(CivError::Timeout | CivError::Gone) => {
                    self.word.quiet_until = Some(Instant::now() + LATE_ANSWER);
                    Said::Nothing
                }
            }
        } else {
            let radio = self.rigctld_civ_address()?;
            if self.word.echoes || self.line_is_held() || self.owes_answers() {
                return None;
            }
            self.ask_through_rigctld(radio, question)
        };
        let value = match &said {
            Said::Answer(data) => read(data),
            Said::NoValue | Said::Nothing => None,
        };
        let asked = &mut self.word.asked[question.number];
        if value.is_some() {
            *asked = Asked {
                known: true,
                unanswered: 0,
            };
        } else if !asked.known || matches!(said, Said::Nothing) {
            asked.unanswered += 1;
        }
        value
    }

    /// One question through rigctld's `\send_raw`. The first frame back is the answer, unless another one
    /// came ahead of it: then rigctld is cleared of the answer behind that one, and asked again.
    fn ask_through_rigctld(&mut self, radio: u8, question: &Question) -> Said {
        // No read of its in between.
        self.hold_smeter_reader();
        let [cmd, sub] = question.asks;
        let asked = Frame {
            to: radio,
            from: ASKER,
            cmd,
            data: vec![sub],
        };
        for _ in 0..3 {
            let Some(first) = self.send_raw_civ(&asked.to_bytes(), "icom") else {
                return Said::Nothing;
            };
            match Frame::parse(&first) {
                Some(f) if f == asked => {
                    // The answer is behind it. Asked once more, for an end that is known: that answer,
                    // the echo and the second answer, all read.
                    self.word.echoes = true;
                    let rest = 2 * (7 + question.answer) + first.len();
                    let _ = self.send_raw_civ(&asked.to_bytes(), &rest.to_string());
                    return Said::NoValue;
                }
                Some(f) if f.to == ASKER && f.from == radio => {
                    if f.cmd == cmd && f.data.first() == Some(&sub) {
                        return Said::Answer(f.data[1..].to_vec());
                    }
                    if f.is_nak() {
                        return Said::NoValue;
                    }
                }
                _ => {}
            }
            // `0`: rigctld waits for nothing, and drops what has come. A lone end byte is no command.
            std::thread::sleep(ANSWER_IS_IN);
            let _ = self.send_raw_civ(&[END], "0");
            if self.line_is_held() {
                return Said::Nothing;
            }
        }
        Said::NoValue
    }

    /// Write `bytes` through rigctld and read what comes back: up to the end of a frame (`icom`), or that
    /// many bytes. `None` = nothing. Where rigctld did not say so in time, it still waits for the radio, and
    /// the line is held for as long.
    fn send_raw_civ(&mut self, bytes: &[u8], until: &str) -> Option<Vec<u8>> {
        let hex: Vec<String> = bytes.iter().map(|b| format!("x{b:02x}")).collect();
        let line = format!("+\\send_raw {until} {}\n", hex.join(":"));
        let asked = Instant::now();
        let deadline = Some(super::FAST_LINK_DEADLINE_MS);
        let reply = self.command_lines(&line, deadline, None, 3, true, false);
        if self.control.is_some() && self.stream.is_none() {
            self.held_until = Some(asked + RIGCTLD_REOPENS);
        }
        raw_bytes(&reply.ok()?)
    }
}

#[cfg(test)]
#[path = "radio_word_tests.rs"]
mod tests;
