//! THE RADIO'S VFO B, read over a Hamlib `rigctld` without moving the radio off VFO A
//! (`tempo_app::engine::vfo_b` is what it is for).
//!
//! Nexus's own `rigctld` link runs without Hamlib's VFO mode, so no verb on it can name a VFO.
//! `\get_vfo_info VFOB` names one without that mode, but Hamlib 4.7.1 then also reads VFO B's
//! MODE, and on a radio whose mode is not targetable it does so by selecting VFO B
//! (`rig_get_vfo_info`, `justOnceB`). So it is not used, and neither is any raw command: the
//! read is `f VFOB`, in VFO mode.
//!
//! ## A connection of its own ([`VfoBLink`])
//! VFO mode is a property of ONE connection to `rigctld` (`handle_data_arg->vfo_mode`, every
//! release from 4.0 to 4.7.1). It changes the grammar of every verb on that connection, `T`
//! included, so it is never turned on for the link that keys the radio: this is a second one,
//! that carries these reads and nothing else.
//!
//! ## Which radios ([`VfoBCaps`], [`VfoBReader::may_ask`])
//! By what Hamlib says of the radio, never by its make:
//! - `Targetable features:` names `FREQ` (and `MODE`, for the mode): Hamlib then names the VFO to
//!   the radio instead of selecting it.
//! - the radio itself has answered that it is on VFO A. A radio that cannot say which VFO it is
//!   on cannot say which one B is; and Hamlib's Icom driver, the one that falls back to selecting
//!   a VFO when the radio refuses the by-name command, answers Main or Sub or nothing at all.
//!
//! ⛔ RECEIVE TIME ONLY. The radio loop asks under the Sub read-back's gates: nothing keyed or
//! about to be. A read that is not answered in [`REPLY_MS`] is given up, and
//! [`MAX_MISSES`] of them in a row end the asking of that radio until Nexus starts again or
//! another radio is picked. A rebuilt connection alone does not start it over: if it was the
//! read that cost the connection, it would cost it again ([`VfoBReader::reconnected`]).

use std::io::{Error, ErrorKind, Read, Write};
use std::net::TcpStream;
use std::time::{Duration, Instant};
use tempo_app::engine::vfo_b::{VfoBAnswer, VfoBAsk};

/// How often VFO B is read, ms: a readout nobody tunes by.
pub const READ_MS: f64 = 2_000.0;
/// …and on a slow serial link, where each exchange costs the dial and meter more.
pub const SLOW_READ_MS: f64 = 6_000.0;
/// How long one read may take, a fresh connection's setup included: the serial deadline of the link that tunes the radio.
const REPLY_MS: u64 = 700;
/// Unanswered or refused reads in a row before the radio is left alone.
pub const MAX_MISSES: u8 = 3;

/// What a `\dump_caps` reply says about naming a VFO. Absent lines name nothing.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct VfoBCaps {
    pub freq: bool,
    pub mode: bool,
}

impl VfoBCaps {
    pub fn parse(dump_caps: &str) -> VfoBCaps {
        let mut caps = VfoBCaps::default();
        for line in dump_caps.lines() {
            if let Some(rest) = line.trim().strip_prefix("Targetable features:") {
                caps.freq = rest.split_whitespace().any(|t| t == "FREQ");
                caps.mode = rest.split_whitespace().any(|t| t == "MODE");
            }
        }
        caps
    }
}

/// The radio loop's side of it: what it has learned of the radio in hand, all of it forgotten
/// when the radio or its connection changes.
#[derive(Default)]
pub struct VfoBReader {
    /// What `\dump_caps` said; `None` = not asked yet.
    pub caps: Option<VfoBCaps>,
    /// Which VFO the radio last said it is on (`true` = B); `None` = it has not said A or B.
    pub on_vfo_b: Option<bool>,
    /// The radio has been asked which VFO it is on.
    pub vfo_asked: bool,
    pub last_read: Option<f64>,
    misses: u8,
    mode_next: bool,
    link: Option<VfoBLink>,
    /// The radio the misses are counted for.
    radio: Option<VfoBAsk>,
}

impl VfoBReader {
    /// May this radio's VFO B be asked over Hamlib? `None` = not known yet.
    pub fn may_ask(&self, vfo_read_native: Option<bool>) -> Option<bool> {
        if self.gave_up() || vfo_read_native == Some(false) {
            return Some(false);
        }
        if !self.caps?.freq {
            return Some(false);
        }
        match self.on_vfo_b {
            Some(false) => Some(true),
            Some(true) => None, // on B: the dial is VFO B, and the engine asks for nothing
            None => self.vfo_asked.then_some(false),
        }
    }

    /// The connection was rebuilt: everything is learned again but the misses. A read that made
    /// the link drop must not start over with the new one, dropping it again every time.
    pub fn reconnected(&mut self) {
        *self = VfoBReader {
            misses: self.misses,
            radio: self.radio,
            ..Default::default()
        };
    }

    /// The reads from here on are of `radio`: another one's misses are not its.
    pub fn of_radio(&mut self, radio: VfoBAsk) {
        if self.radio != Some(radio) {
            self.radio = Some(radio);
            self.misses = 0;
        }
    }

    pub fn gave_up(&self) -> bool {
        self.misses >= MAX_MISSES
    }

    /// Count a read's outcome, whichever link made it.
    pub fn count(&mut self, answered: bool) {
        self.misses = if answered {
            0
        } else {
            self.misses.saturating_add(1)
        };
    }

    /// Is this read the mode's turn? The frequency and the mode take turns, one exchange a read.
    pub fn take_mode_turn(&mut self) -> bool {
        let mode = self.mode_next;
        self.mode_next = !mode;
        mode
    }

    /// One read over Hamlib. `None` = not answered, counted.
    pub fn read_hamlib(&mut self, addr: &str) -> Option<VfoBAnswer> {
        let mode = self.take_mode_turn() && self.caps.is_some_and(|c| c.mode);
        let answer = self.exchange(addr, mode);
        if let Err(e) = &answer {
            tempo_core::applog::info("cat", &format!("VFO B was not read: {e}"));
        }
        // A connection that failed may still owe the answer: never read on.
        if answer.is_err() {
            self.link = None;
        }
        let answer = answer.ok().flatten();
        // A mode the radio will not report is no reason to lose its frequency.
        self.count(answer.is_some() || (mode && self.link.is_some()));
        answer
    }

    /// `Ok(None)` = refused.
    fn exchange(&mut self, addr: &str, mode: bool) -> std::io::Result<Option<VfoBAnswer>> {
        let by = Instant::now() + Duration::from_millis(REPLY_MS);
        if self.link.is_none() {
            self.link = Some(VfoBLink::open(addr, by)?);
        }
        let link = self.link.as_mut().expect("opened above");
        if mode {
            let reply = link.ask("m VFOB\n", 2, by)?;
            let name = reply.lines().next().unwrap_or("").trim();
            let plain = !name.is_empty()
                && name != "None"
                && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
            return Ok(plain.then(|| VfoBAnswer::Mode(name.to_string())));
        }
        let reply = link.ask("f VFOB\n", 1, by)?;
        Ok(reply
            .lines()
            .find_map(crate::rig::hz_in_line)
            .filter(|hz| *hz > 0)
            .map(VfoBAnswer::Hz))
    }
}

/// A connection to `rigctld` in VFO mode. See the module note.
struct VfoBLink {
    stream: TcpStream,
    addr: String,
}

impl VfoBLink {
    fn open(addr: &str, by: Instant) -> std::io::Result<VfoBLink> {
        let stream = crate::rig::connect_cat(addr)?;
        stream.set_write_timeout(Some(Duration::from_millis(500)))?;
        let mut link = VfoBLink {
            stream,
            addr: addr.to_string(),
        };
        // ⛔ A daemon that did not take VFO mode would read `f VFOB` as `f`, then `V FOB`: a VFO
        // select. So it must say both that it took it and that it is in it.
        let took = link.ask("\\set_vfo_opt 1\n", 1, by)?;
        let is_in = link.ask("\\chk_vfo\n", 1, by)?;
        if took.trim() != "RPRT 0" || is_in.trim().trim_start_matches("CHKVFO ") != "1" {
            return Err(Error::new(
                ErrorKind::Unsupported,
                "this CAT server cannot name a VFO",
            ));
        }
        Ok(link)
    }

    /// Send `line` and read its answer by `by`: `lines` lines, or an `RPRT` one.
    fn ask(&mut self, line: &str, lines: usize, by: Instant) -> std::io::Result<String> {
        let sent = Instant::now();
        let reply = self.ask_by(line, lines, by);
        crate::cat_trace::exchange(
            Some(&self.addr),
            line,
            sent,
            reply.as_deref().map_err(|e| e.kind()),
        );
        reply
    }

    fn ask_by(&mut self, line: &str, lines: usize, by: Instant) -> std::io::Result<String> {
        self.stream.write_all(line.as_bytes())?;
        let mut out: Vec<u8> = Vec::new();
        let mut buf = [0u8; 256];
        loop {
            let left = by.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Err(Error::new(ErrorKind::TimedOut, "no answer in time"));
            }
            self.stream.set_read_timeout(Some(left))?;
            match self.stream.read(&mut buf) {
                Ok(0) => return Err(ErrorKind::UnexpectedEof.into()),
                Ok(n) => out.extend_from_slice(&buf[..n]),
                Err(e)
                    if matches!(
                        e.kind(),
                        ErrorKind::WouldBlock | ErrorKind::TimedOut | ErrorKind::Interrupted
                    ) =>
                {
                    continue
                }
                Err(e) => return Err(e),
            }
            let text = String::from_utf8_lossy(&out);
            if out.ends_with(b"\n")
                && (text.lines().count() >= lines || text.lines().any(|l| l.starts_with("RPRT")))
            {
                return Ok(text.into_owned());
            }
        }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::io::{BufRead, BufReader};
    use std::sync::{Arc, Mutex};

    /// A `rigctld` that answers each line from `answer`, and what it was sent.
    /// Each connection has a thread of its own, as `rigctld` serves them.
    pub(crate) fn server(
        answer: impl Fn(&str) -> Option<String> + Send + Sync + 'static,
    ) -> (String, Arc<Mutex<Vec<String>>>) {
        let answer = Arc::new(answer);
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap().to_string();
        let log = Arc::new(Mutex::new(Vec::new()));
        let seen = Arc::clone(&log);
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { return };
                let (seen, answer) = (Arc::clone(&seen), Arc::clone(&answer));
                std::thread::spawn(move || {
                    for line in BufReader::new(stream.try_clone().unwrap()).lines() {
                        let Ok(line) = line else { return };
                        let reply = answer(&line);
                        seen.lock().unwrap().push(line);
                        if reply.is_some_and(|r| stream.write_all(r.as_bytes()).is_err()) {
                            return;
                        }
                    }
                });
            }
        });
        (addr, log)
    }

    fn said(reply: &str) -> Option<String> {
        Some(reply.to_string())
    }

    fn reader(freq: bool, mode: bool) -> VfoBReader {
        VfoBReader {
            caps: Some(VfoBCaps { freq, mode }),
            on_vfo_b: Some(false),
            vfo_asked: true,
            ..Default::default()
        }
    }

    #[test]
    fn reads_the_frequency_and_mode_by_name_and_selects_nothing() {
        let (addr, log) = server(|l| {
            said(match l {
                "\\set_vfo_opt 1" => "RPRT 0\n",
                "\\chk_vfo" => "1\n",
                "f VFOB" => "7025100\n",
                "m VFOB" => "CW\n500\n",
                _ => "RPRT -1\n",
            })
        });
        let mut r = reader(true, true);
        assert_eq!(r.read_hamlib(&addr), Some(VfoBAnswer::Hz(7_025_100)));
        assert_eq!(r.read_hamlib(&addr), Some(VfoBAnswer::Mode("CW".into())));
        assert_eq!(r.read_hamlib(&addr), Some(VfoBAnswer::Hz(7_025_100)));
        assert_eq!(
            *log.lock().unwrap(),
            ["\\set_vfo_opt 1", "\\chk_vfo", "f VFOB", "m VFOB", "f VFOB"],
            "VFO mode once, then reads that name the VFO, and no select"
        );
    }

    /// Hamlib's own hazard: a mode it cannot target, it reads by selecting the VFO.
    #[test]
    fn a_mode_hamlib_cannot_target_is_never_asked_for() {
        let (addr, log) = server(|l| {
            said(match l {
                "\\set_vfo_opt 1" => "RPRT 0\n",
                "\\chk_vfo" => "CHKVFO 1\n", // Hamlib 4.4 and before
                _ => "7025100\n",
            })
        });
        let mut r = reader(true, false);
        for _ in 0..3 {
            assert_eq!(r.read_hamlib(&addr), Some(VfoBAnswer::Hz(7_025_100)));
        }
        assert!(!log.lock().unwrap().iter().any(|l| l.starts_with('m')));
    }

    /// Outside VFO mode `f VFOB` is `f` and then `V FOB`, a VFO select: it must never go out.
    #[test]
    fn a_server_not_in_vfo_mode_is_never_sent_a_named_read() {
        let (addr, log) = server(|l| {
            said(match l {
                "\\set_vfo_opt 1" => "RPRT 0\n",
                _ => "CHKVFO 0\n",
            })
        });
        let mut r = reader(true, true);
        for _ in 0..MAX_MISSES {
            assert_eq!(r.read_hamlib(&addr), None);
        }
        assert!(r.gave_up());
        assert!(!log.lock().unwrap().iter().any(|l| l.contains("VFOB")));
    }

    #[test]
    fn a_radio_that_refuses_or_stays_silent_is_left_alone_after_three_misses() {
        for silent in [false, true] {
            let (addr, _log) = if silent {
                server(|l| match l {
                    "\\set_vfo_opt 1" => said("RPRT 0\n"),
                    "\\chk_vfo" => said("1\n"),
                    _ => None,
                })
            } else {
                server(|l| {
                    said(match l {
                        "\\set_vfo_opt 1" => "RPRT 0\n",
                        "\\chk_vfo" => "1\n",
                        _ => "RPRT -11\n",
                    })
                })
            };
            let mut r = reader(true, false);
            assert_eq!(r.may_ask(Some(true)), Some(true));
            let began = Instant::now();
            for _ in 0..MAX_MISSES {
                assert_eq!(r.read_hamlib(&addr), None);
            }
            assert_eq!(r.may_ask(Some(true)), Some(false), "silent: {silent}");
            assert!(began.elapsed() < Duration::from_millis(u64::from(MAX_MISSES) * 1_000));
        }
    }

    /// A read that costs the connection must not be made again on every connection it costs.
    #[test]
    fn a_rebuilt_connection_keeps_the_misses_and_another_radio_does_not() {
        let mut e = tempo_app::engine::Engine::new("W9XYZ", "EN37", 0);
        e.set_operating_mode("phone", false);
        let ask = |e: &mut tempo_app::engine::Engine| e.vfo_b_ask().expect("Phone");
        let mut r = reader(true, true);
        r.of_radio(ask(&mut e));
        for _ in 0..MAX_MISSES {
            r.count(false);
            r.reconnected();
            r.of_radio(ask(&mut e));
        }
        assert!(r.gave_up(), "three connections, three misses");
        assert_eq!(r.caps, None, "what the radio can do is learned again");
        let mut s = e.settings().clone();
        s.rig_model += 1;
        e.apply_settings(s);
        r.of_radio(ask(&mut e));
        assert!(!r.gave_up(), "another radio's misses are not its");
    }

    #[test]
    fn only_a_radio_that_says_it_is_on_vfo_a_is_asked() {
        assert_eq!(reader(false, true).may_ask(Some(true)), Some(false));
        assert_eq!(reader(true, true).may_ask(Some(false)), Some(false));
        assert_eq!(reader(true, true).may_ask(Some(true)), Some(true));
        assert_eq!(VfoBReader::default().may_ask(None), None, "not known yet");
        let mut r = reader(true, true);
        r.on_vfo_b = Some(true);
        assert_eq!(r.may_ask(Some(true)), None, "on B the dial is VFO B");
        r.on_vfo_b = None; // it answered Main, Sub or MEM
        assert_eq!(r.may_ask(Some(true)), Some(false));
        r.vfo_asked = false;
        assert_eq!(r.may_ask(Some(true)), None);
    }

    #[test]
    fn the_caps_are_hamlibs_own_line() {
        let dump = "Can get VFO:\tY\nTargetable features: FREQ MODE LEVEL\n";
        assert_eq!(
            VfoBCaps::parse(dump),
            VfoBCaps {
                freq: true,
                mode: true
            }
        );
        let dump = "Targetable features: FREQ\n";
        assert_eq!(
            VfoBCaps::parse(dump),
            VfoBCaps {
                freq: true,
                mode: false
            }
        );
        assert_eq!(VfoBCaps::parse(""), VfoBCaps::default());
    }
}
