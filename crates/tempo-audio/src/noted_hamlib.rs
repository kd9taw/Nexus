//! Test-only. HAMLIB WITH ITS NOTE, in front of a small Icom.
//!
//! rigctld does not ask the radio each time it is asked. `f` and `t` come from a note up to 1.1 s old
//! and `s` from one up to 1.5 s old, a repeated `S 1` goes nowhere, and an `I` with the frequency the
//! note already holds is not sent (Hamlib 4.7.1, `rig_set_split_freq`). `\send_raw` goes past the note,
//! straight to the radio, and hands back the first frame that comes, or as many bytes as it is told to
//! wait for. What it does not take stays in the buffer: the next command reads it as its own answer and
//! fails, though the radio did what it was told. Measured on rigctld 4.6.5 and 4.7.1.
//!
//! The radio ([`Icom`]) has SPLIT, A and B, Main and Sub, satellite mode and `1C 03`. Where it would
//! transmit is ASSUMED, not taken from a real one: Main's other VFO in SPLIT, Sub in satellite mode,
//! Main's selected VFO otherwise. It also stands on Nexus's own CI-V daemon ([`Wire`]).

use crate::civ::frame::{bcd_to_freq, freq_to_bcd, Frame, END};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

const F_AND_T: Duration = Duration::from_millis(1_100);
const S: Duration = Duration::from_millis(1_500);
/// How long rigctld waits for a silent Icom, and how long after the question it answers again: it closes
/// the port and opens it in between. Measured: 3.53 s on 4.6.5, 2.55 s on 4.7.1.
const TIMEOUT: Duration = Duration::from_millis(1_000);
const ANSWERS_AGAIN: Duration = Duration::from_millis(3_530);

/// What the radio is set to: all that a question must leave alone.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Set {
    /// `[main [a, b], sub [a, b]]`, Hz.
    pub dials: [[u64; 2]; 2],
    /// The selected VFO of Main and of Sub.
    pub selected: [usize; 2],
    /// The band with access: 0 Main, 1 Sub.
    pub access: usize,
    pub split: bool,
    pub satellite: bool,
    pub keyed: bool,
}

pub(crate) struct Icom {
    pub addr: u8,
    pub set: Set,
    /// Every frame it was sent, from the command byte on.
    pub heard: Vec<Vec<u8>>,
    /// It refuses these commands (`FA`), as a radio does that lacks them.
    pub lacks: Vec<[u8; 2]>,
    /// It has a blank memory on: its frequencies are `FF`.
    pub blank: bool,
    /// It answers nothing.
    pub silent: bool,
    /// Its cable gives every frame back ahead of the answer.
    pub echoes: bool,
    /// …in one piece with the answer: rigctld, done with a raw question, drops all that is in, the answer
    /// too. Behind an echo that comes first the answer is still on its way, and stays.
    pub together: bool,
    /// This frame, whole, comes ahead of the next answer.
    pub ahead: Vec<u8>,
    /// This many more answers come behind a frame it sends by itself: its dial, as the knob turns.
    pub turning: u32,
    /// How often rigctld closed its port and opened it again.
    pub reopened: u32,
    /// How many commands came to rigctld while it had the port closed.
    pub into_closed: u32,
}

impl Icom {
    pub(crate) fn new(addr: u8) -> Arc<Mutex<Icom>> {
        Arc::new(Mutex::new(Icom {
            addr,
            set: Set {
                dials: [[1_296_100_000, 1_296_200_000], [435_100_000, 435_200_000]],
                selected: [0, 0],
                access: 0,
                split: false,
                satellite: false,
                keyed: false,
            },
            heard: Vec::new(),
            lacks: Vec::new(),
            blank: false,
            silent: false,
            echoes: false,
            together: false,
            ahead: Vec::new(),
            turning: 0,
            reopened: 0,
            into_closed: 0,
        }))
    }

    pub(crate) fn tx_hz(&self) -> u64 {
        let s = &self.set;
        if s.satellite {
            s.dials[1][s.selected[1]]
        } else {
            s.dials[0][s.selected[0] ^ usize::from(s.split)]
        }
    }

    pub(crate) fn dial(&mut self) -> &mut u64 {
        let band = self.set.access;
        &mut self.set.dials[band][self.set.selected[band]]
    }

    /// How often it was asked exactly `body`.
    pub(crate) fn asked(&self, body: &[u8]) -> usize {
        self.heard.iter().filter(|b| *b == body).count()
    }

    fn digits(&self, hz: u64) -> Vec<u8> {
        if self.blank {
            vec![0xFF; 5]
        } else {
            freq_to_bcd(hz).to_vec()
        }
    }

    /// What it does with `body`, and its answer from the command byte on.
    fn act(&mut self, body: &[u8]) -> Vec<u8> {
        const OK: u8 = 0xFB;
        const REFUSED: u8 = 0xFA;
        if self.lacks.iter().any(|l| body.starts_with(l)) {
            return vec![REFUSED];
        }
        let band = self.set.access;
        let selected = self.set.selected[band];
        match body {
            [0x03] => [vec![0x03], self.digits(self.set.dials[band][selected])].concat(),
            [0x05, hz @ ..] if hz.len() == 5 => {
                self.set.dials[band][selected] = bcd_to_freq(hz);
                vec![OK]
            }
            [0x25, ..] if self.set.satellite => vec![REFUSED],
            [0x25, other @ (0 | 1)] => {
                let hz = self.set.dials[band][selected ^ usize::from(*other)];
                [vec![0x25, *other], self.digits(hz)].concat()
            }
            [0x25, other @ (0 | 1), hz @ ..] if hz.len() == 5 => {
                self.set.dials[band][selected ^ usize::from(*other)] = bcd_to_freq(hz);
                vec![OK]
            }
            [0x07, vfo @ (0 | 1)] => {
                self.set.selected[band] = usize::from(*vfo);
                vec![OK]
            }
            [0x07, to @ (0xD0 | 0xD1)] => {
                self.set.access = usize::from(*to & 1);
                vec![OK]
            }
            [0x0F] => vec![0x0F, u8::from(self.set.split)],
            [0x0F, on @ (0 | 1)] => {
                self.set.split = *on == 1;
                vec![OK]
            }
            [0x16, 0x5A] => vec![0x16, 0x5A, u8::from(self.set.satellite)],
            [0x16, 0x5A, on @ (0 | 1)] => {
                self.set.satellite = *on == 1;
                vec![OK]
            }
            [0x1C, 0x00] => vec![0x1C, 0x00, u8::from(self.set.keyed)],
            [0x1C, 0x00, on @ (0 | 1)] => {
                self.set.keyed = *on == 1;
                vec![OK]
            }
            [0x1C, 0x03] => [vec![0x1C, 0x03], self.digits(self.tx_hz())].concat(),
            _ => vec![REFUSED],
        }
    }

    /// The bytes that come back for one frame on its bus.
    fn hear(&mut self, bytes: &[u8]) -> Vec<u8> {
        let mut back = Vec::new();
        if self.echoes {
            back.extend_from_slice(bytes);
        }
        let Some(asked) = Frame::parse(bytes).filter(|f| f.to == self.addr) else {
            return back;
        };
        let body = [vec![asked.cmd], asked.data.clone()].concat();
        self.heard.push(body.clone());
        if self.silent {
            return back;
        }
        back.append(&mut self.ahead);
        if self.turning > 0 {
            self.turning -= 1;
            let dial = freq_to_bcd(*self.dial());
            back.extend([&[0xFE, 0xFE, 0x00, self.addr, 0x00], &dial[..], &[END]].concat());
        }
        let answer = self.act(&body);
        back.extend([&[0xFE, 0xFE, asked.from, self.addr], &answer[..], &[END]].concat());
        back
    }
}

pub(crate) fn lock(radio: &Mutex<Icom>) -> MutexGuard<'_, Icom> {
    radio.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The radio's bus, as Nexus's own CI-V daemon has it open.
pub(crate) struct Wire {
    pub radio: Arc<Mutex<Icom>>,
    pub back: Vec<u8>,
}

impl Write for Wire {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        for frame in buf.split_inclusive(|b| *b == END) {
            self.back.extend(lock(&self.radio).hear(frame));
        }
        Ok(buf.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

impl Read for Wire {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if self.back.is_empty() {
            std::thread::sleep(Duration::from_millis(2));
            return Err(io::Error::new(io::ErrorKind::TimedOut, "no data"));
        }
        let n = buf.len().min(self.back.len());
        buf[..n].copy_from_slice(&self.back[..n]);
        self.back.drain(..n);
        Ok(n)
    }
}

/// What rigctld holds: its note, and the bytes of the radio's it has not read.
struct Hamlib {
    radio: Arc<Mutex<Icom>>,
    model: u32,
    f: Option<(u64, Instant)>,
    t: Option<(bool, Instant)>,
    s: Option<(bool, Instant)>,
    tx: Option<u64>,
    unread: Vec<u8>,
    /// The port is closed until then, after a wait in vain.
    closed: Option<Instant>,
}

impl Hamlib {
    /// One command of Hamlib's own, and the body of what it takes for the answer.
    fn civ(&mut self, body: &[u8]) -> Option<Vec<u8>> {
        let addr = lock(&self.radio).addr;
        let frame = [&[0xFE, 0xFE, addr, 0xE0], body, &[END]].concat();
        let back = lock(&self.radio).hear(&frame);
        // The first frame there is, and the rest is dropped.
        let first_left = !self.unread.is_empty();
        self.unread.extend(back);
        let own = std::mem::take(&mut self.unread);
        let own = own
            .split_inclusive(|b| *b == END)
            .filter_map(Frame::parse)
            .find(|f| f.from == addr)?;
        (!first_left).then(|| [vec![own.cmd], own.data].concat())
    }

    fn told(&mut self, body: &[u8]) -> String {
        match self.civ(body).as_deref() {
            Some([0xFB]) => "RPRT 0\n".into(),
            Some(_) => "RPRT -9\n".into(),
            None => "RPRT -5\n".into(),
        }
    }

    fn send_raw(&mut self, until: &str, hex: &str) -> String {
        let frame: Vec<u8> = hex
            .split(':')
            .map(|b| u8::from_str_radix(b.trim_start_matches('x'), 16).unwrap())
            .collect();
        let back = lock(&self.radio).hear(&frame);
        self.unread.extend(back);
        let n = match until {
            "0" => {
                self.unread.clear();
                return format!("send_raw: 0 {hex}\nSend raw answer: No answer\nRPRT 0\n");
            }
            "icom" => self.unread.iter().position(|b| *b == END).map(|i| i + 1),
            n => Some(n.parse::<usize>().unwrap()).filter(|n| *n <= self.unread.len()),
        };
        let asked = format!("send_raw: {until} {hex}\n");
        let Some(n) = n else {
            std::thread::sleep(TIMEOUT);
            self.unread.clear();
            self.closed = Some(Instant::now() + ANSWERS_AGAIN - TIMEOUT);
            lock(&self.radio).reopened += 1;
            return format!("{asked}RPRT -5\n");
        };
        let taken: String = (self.unread.drain(..n).map(|b| format!("0x{b:02x} "))).collect();
        if lock(&self.radio).together {
            self.unread.clear();
        }
        format!("{asked}Send raw answer: {taken} \nRPRT 0\n")
    }

    fn answer(&mut self, line: &str) -> String {
        let fresh = |at: Instant, age: Duration| at.elapsed() < age;
        if let Some(closed) = self.closed.take() {
            let left = closed.saturating_duration_since(Instant::now());
            lock(&self.radio).into_closed += u32::from(!left.is_zero());
            std::thread::sleep(left);
        }
        let words: Vec<&str> = line.split_whitespace().collect();
        match words[..] {
            ["+\\dump_state"] => format!("dump_state:\n1\n{}\n2\nRPRT 0\n", self.model),
            ["+\\send_raw", until, hex] => self.send_raw(until, hex),
            ["f"] => {
                if let Some((hz, _)) = self.f.filter(|(_, at)| fresh(*at, F_AND_T)) {
                    return format!("{hz}\n");
                }
                match self.civ(&[0x03]).as_deref() {
                    Some([0x03, hz @ ..]) => {
                        let hz = bcd_to_freq(hz);
                        self.f = Some((hz, Instant::now()));
                        format!("{hz}\n")
                    }
                    _ => "RPRT -9\n".into(),
                }
            }
            ["t"] => {
                if let Some((on, _)) = self.t.filter(|(_, at)| fresh(*at, F_AND_T)) {
                    return format!("{}\n", u8::from(on));
                }
                match self.civ(&[0x1C, 0x00]).as_deref() {
                    Some([0x1C, 0x00, on]) => {
                        self.t = Some((*on == 1, Instant::now()));
                        format!("{on}\n")
                    }
                    _ => "RPRT -9\n".into(),
                }
            }
            ["s"] => {
                if self.s.is_none_or(|(_, at)| !fresh(at, S)) {
                    match self.civ(&[0x0F]).as_deref() {
                        Some([0x0F, on]) => self.s = Some((*on == 1, Instant::now())),
                        _ => return "RPRT -9\n".into(),
                    }
                }
                let on = self.s.is_some_and(|(on, _)| on);
                format!("{}\nVFOB\n", u8::from(on))
            }
            ["F", hz] => {
                let hz = hz.parse::<f64>().unwrap() as u64;
                self.f = Some((hz, Instant::now()));
                self.told(&[&[0x05], &freq_to_bcd(hz)[..]].concat())
            }
            ["I", hz] => {
                let hz = hz.parse::<f64>().unwrap() as u64;
                if self.tx.replace(hz) == Some(hz) {
                    return "RPRT 0\n".into();
                }
                self.told(&[&[0x25, 0x01], &freq_to_bcd(hz)[..]].concat())
            }
            ["T", on] => {
                let on = on != "0";
                self.t = Some((on, Instant::now()));
                self.told(&[0x1C, 0x00, u8::from(on)])
            }
            ["S", on, _] => {
                let on = on == "1";
                if on && self.s.is_some_and(|(noted, _)| noted) {
                    return "RPRT 0\n".into();
                }
                self.s = Some((on, Instant::now()));
                self.told(&[0x0F, u8::from(on)])
            }
            ["m"] => "USB\n2400\n".into(),
            ["l", _] => "-20\n".into(),
            _ => "RPRT 0\n".into(),
        }
    }
}

/// The address of a rigctld that serves Hamlib `model` in front of `radio`, until the test ends.
pub(crate) fn serve(model: u32, radio: &Arc<Mutex<Icom>>) -> String {
    let listener = crate::stand_in::listen();
    let addr = listener.local_addr().unwrap().to_string();
    let hamlib = Arc::new(Mutex::new(Hamlib {
        radio: Arc::clone(radio),
        model,
        f: None,
        t: None,
        s: None,
        tx: None,
        unread: Vec::new(),
        closed: None,
    }));
    std::thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            let hamlib = Arc::clone(&hamlib);
            std::thread::spawn(move || {
                let lines = BufReader::new(stream.try_clone().unwrap()).lines();
                for line in lines.map_while(Result::ok) {
                    let reply = hamlib.lock().unwrap().answer(line.trim());
                    if stream.write_all(reply.as_bytes()).is_err() {
                        return;
                    }
                }
            });
        }
    });
    addr
}
