//! Icom CI-V frame + BCD codec layer — pure, no I/O, no `serialport` dependency.
//!
//! A CI-V message on the wire is:
//!
//! ```text
//! FE FE <to> <from> <cmd> [<sub>] [<data…>] FD
//! ```
//!
//! `FE FE` is the preamble, `FD` the terminator. `<to>`/`<from>` are one-byte CI-V
//! addresses (the radio's address and the controller's). Frequencies and several other
//! fields are **little-endian BCD** — two decimal digits per byte, least-significant byte
//! first. A set command is acknowledged by a bare `FB` (OK) or `FA` (NG) in the command
//! position of the reply frame.
//!
//! Framing is unambiguous for the standard command set because data bytes are BCD
//! (`0x00`–`0x99`) or bounded command/level bytes — none of the control bytes
//! (`FE`/`FD`/`FB`/`FA`) ever appear in data. That holds for the spectrum-scope stream,
//! command `0x27`, too: its counters and frequencies are BCD and its waveform points top out at
//! `0xC8` (see `scope.rs`), so [`FrameSplitter`] splits it like any other frame and can treat a
//! second `FE FE` before an `FD` as a new frame.
//!
//! Everything here is exhaustively unit-tested and hardware-independent — it is the
//! foundation the serial CI-V engine and native panadapter build on.

/// CI-V preamble byte (two of these begin a frame).
pub const PREAMBLE: u8 = 0xFE;
/// CI-V frame terminator.
pub const END: u8 = 0xFD;
/// Positive acknowledge (a set command succeeded).
pub const OK: u8 = 0xFB;
/// Negative acknowledge (a command was rejected).
pub const NG: u8 = 0xFA;

/// The controller (PC) CI-V address Nexus transmits as. `0xE0` is the Icom default for a
/// computer on the bus; the radio replies addressed to this.
pub const CONTROLLER: u8 = 0xE0;

/// A parsed CI-V frame. `cmd` is the command byte; `data` is everything between the
/// command byte and the `FD` terminator. For commands that take a sub-command, that
/// sub-command is `data[0]` — which commands take one is command-specific, so it is not
/// split out here.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Frame {
    pub to: u8,
    pub from: u8,
    pub cmd: u8,
    pub data: Vec<u8>,
}

impl Frame {
    /// Build a controller → radio command frame addressed from [`CONTROLLER`].
    pub fn command(radio: u8, cmd: u8, data: &[u8]) -> Self {
        Frame {
            to: radio,
            from: CONTROLLER,
            cmd,
            data: data.to_vec(),
        }
    }

    /// Serialize to wire bytes: `FE FE <to> <from> <cmd> <data…> FD`.
    pub fn to_bytes(&self) -> Vec<u8> {
        let mut v = Vec::with_capacity(6 + self.data.len());
        v.push(PREAMBLE);
        v.push(PREAMBLE);
        v.push(self.to);
        v.push(self.from);
        v.push(self.cmd);
        v.extend_from_slice(&self.data);
        v.push(END);
        v
    }

    /// Parse ONE complete frame from bytes that include the leading `FE FE` and trailing
    /// `FD`. Returns `None` if the bytes are not a well-formed frame (bad preamble/
    /// terminator, or too short to hold `to`/`from`/`cmd`).
    pub fn parse(bytes: &[u8]) -> Option<Frame> {
        // Shortest legal frame is `FE FE to from cmd FD` = 6 bytes.
        if bytes.len() < 6 {
            return None;
        }
        if bytes[0] != PREAMBLE || bytes[1] != PREAMBLE {
            return None;
        }
        if *bytes.last().unwrap() != END {
            return None;
        }
        let body = &bytes[2..bytes.len() - 1]; // between `FE FE` and `FD`
        if body.len() < 3 {
            return None;
        }
        Some(Frame {
            to: body[0],
            from: body[1],
            cmd: body[2],
            data: body[3..].to_vec(),
        })
    }

    /// True if this frame is a bare positive acknowledge (`FB`) — a set command succeeded.
    pub fn is_ack(&self) -> bool {
        self.cmd == OK && self.data.is_empty()
    }

    /// True if this frame is a bare negative acknowledge (`FA`) — a command was rejected.
    pub fn is_nak(&self) -> bool {
        self.cmd == NG && self.data.is_empty()
    }
}

/// Encode a frequency in Hz as Icom's 5-byte little-endian BCD (10 decimal digits, so up
/// to 9,999,999,999 Hz — comfortably past the IC-9700's 1.3 GHz). Any digits above the
/// tenth are dropped; the IC-905's 10 GHz dial takes [`freq_to_bcd12`].
pub fn freq_to_bcd(hz: u64) -> [u8; 5] {
    let mut out = [0u8; 5];
    let mut n = hz % 10_000_000_000; // keep 10 digits
    for b in out.iter_mut() {
        let lo = (n % 10) as u8;
        n /= 10;
        let hi = (n % 10) as u8;
        n /= 10;
        *b = (hi << 4) | lo;
    }
    out
}

/// Encode a frequency in Hz as 6-byte little-endian BCD (12 digits): [`freq_to_bcd`]'s five
/// bytes, then a sixth holding the 100 GHz digit over the 10 GHz digit. The IC-905's dial on its
/// 10 GHz band (CI-V Reference Guide A7711-9EX-2, PDF p. 17). Any digits above the twelfth are
/// dropped.
pub fn freq_to_bcd12(hz: u64) -> [u8; 6] {
    let mut out = [0u8; 6];
    out[..5].copy_from_slice(&freq_to_bcd(hz));
    let top = hz / 10_000_000_000; // the 10 GHz digit and up
    out[5] = ((((top / 10) % 10) as u8) << 4) | ((top % 10) as u8);
    out
}

/// Decode little-endian BCD bytes back to Hz. Any non-decimal nibble (`> 9`, e.g. from a
/// corrupt read) is treated as `0` rather than producing a wild value. Works for any
/// length; Icom frequency fields are 5 bytes (6 for the IC-905's dial on its 10 GHz band).
pub fn bcd_to_freq(bytes: &[u8]) -> u64 {
    let mut hz = 0u64;
    let mut mult = 1u64;
    for &b in bytes {
        let lo = (b & 0x0F) as u64;
        let hi = (b >> 4) as u64;
        hz += if lo > 9 { 0 } else { lo } * mult;
        mult *= 10;
        hz += if hi > 9 { 0 } else { hi } * mult;
        mult *= 10;
    }
    hz
}

/// The longest frame any radio here sends: a network scope sweep, which arrives as ONE frame —
/// `FE FE <to> <from> 27`, the IC-7610's or IC-7760's 704-byte division (the `00` sub-command,
/// the header and 689 points), then `FD`: 711 bytes. See `scope.rs`,
/// `a_network_sweep_is_one_frame_read_on_each_radios_own_scale`, for the guides' numbers.
const LONGEST_FRAME: usize = 711;

/// The most an unfinished frame may hold before [`FrameSplitter`] gives up on it. Twice the
/// longest real frame: a frame that has run past this can only be a lost `FD` (a fault on the
/// line, a wrong baud rate, a confused network peer), and without a cap it would be kept, and
/// grow, for as long as the noise lasts.
const MAX_HELD: usize = 2 * LONGEST_FRAME;

/// Reassembles complete CI-V frames from an arbitrary incoming byte stream (serial reads
/// arrive in arbitrary chunks). Resynchronizes on the `FE FE` preamble, discards garbage
/// between frames, buffers partial frames until the `FD` terminator arrives, and drops
/// **echoes** of our own transmissions (a half-duplex CI-V bus echoes back what the
/// controller sends — those frames carry `from == CONTROLLER`).
///
/// An unfinished frame is dropped, and the splitter resynchronizes, when a new `FE FE` comes
/// before its `FD` (no frame body ever carries `FE`, so that is a new frame and the old one
/// lost its end), or when it has grown past [`MAX_HELD`]. So the buffer never holds more than
/// `MAX_HELD` bytes between calls, and the frame after the noise is read whole.
#[derive(Debug, Default)]
pub struct FrameSplitter {
    buf: Vec<u8>,
    /// A drop has been logged and no good frame has come since: further drops in the same
    /// burst of noise are not logged again.
    dropping: bool,
    /// How many drops were logged (tests count them; the log itself is inert in tests).
    #[cfg(test)]
    drops_logged: usize,
}

impl FrameSplitter {
    pub fn new() -> Self {
        Self::default()
    }

    /// Feed newly-received bytes; return every complete, non-echo frame now available.
    pub fn push(&mut self, bytes: &[u8]) -> Vec<Frame> {
        self.buf.extend_from_slice(bytes);
        let mut out = Vec::new();
        loop {
            // Align to the next `FE FE` preamble, dropping any leading garbage.
            match find_preamble(&self.buf) {
                Some(0) => {}
                Some(start) => {
                    self.buf.drain(..start);
                }
                None => {
                    // No preamble in the buffer. Keep only a trailing lone `FE` (it may be
                    // the first half of a preamble split across reads); drop the rest.
                    let keep = usize::from(self.buf.last() == Some(&PREAMBLE));
                    let cut = self.buf.len() - keep;
                    self.buf.drain(..cut);
                    break;
                }
            }
            // Find the terminator after the preamble (data never contains `FD`).
            let end = self.buf.iter().position(|&b| b == END);
            // A later `FE FE` before it starts a new frame: the one before lost its end. Start
            // from the LAST preamble, so a run of `FE`s ahead of a frame reads as that frame.
            let open = &self.buf[..end.unwrap_or(self.buf.len())];
            if let Some(restart) = open.windows(2).rposition(|w| w == [PREAMBLE, PREAMBLE]) {
                if restart > 0 {
                    // Extra preamble bytes are not a lost frame: only a body is worth a note.
                    if open[..restart].iter().any(|&b| b != PREAMBLE) {
                        self.note_drop(restart, "a new frame began before its end");
                    }
                    self.buf.drain(..restart);
                    continue;
                }
            }
            let Some(end) = end else {
                break; // frame not complete yet — wait for more bytes
            };
            let frame_bytes: Vec<u8> = self.buf.drain(..=end).collect();
            if let Some(f) = Frame::parse(&frame_bytes) {
                self.dropping = false;
                if f.from != CONTROLLER {
                    out.push(f);
                }
            }
            // A malformed span was drained; keep scanning what's left.
        }
        if self.buf.len() > MAX_HELD {
            // Only an unfinished frame is held, and none is this long: its `FD` was lost. Keep
            // a trailing lone `FE` (half a preamble, as above); drop the rest.
            let keep = usize::from(self.buf.last() == Some(&PREAMBLE));
            let cut = self.buf.len() - keep;
            self.note_drop(cut, "no end within the longest frame's length");
            self.buf.drain(..cut);
        }
        out
    }

    /// Log a dropped unfinished frame at debug level — once per burst of noise: nothing more is
    /// logged until a good frame has been read, so a noisy line writes one line, not one a read.
    fn note_drop(&mut self, bytes: usize, why: &str) {
        if std::mem::replace(&mut self.dropping, true) {
            return;
        }
        #[cfg(test)]
        {
            self.drops_logged += 1;
        }
        if tempo_core::applog::debug_enabled() {
            tempo_core::applog::debug(
                "civ-resync",
                &format!("dropped {bytes} bytes of an unfinished CI-V frame: {why}"),
            );
        }
    }
}

/// Index of the first `FE FE` in `buf`, if any.
fn find_preamble(buf: &[u8]) -> Option<usize> {
    buf.windows(2)
        .position(|w| w[0] == PREAMBLE && w[1] == PREAMBLE)
}

#[cfg(test)]
mod proptests;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn command_frame_round_trips_on_the_wire() {
        // Read frequency (cmd 0x03) to the IC-9700 (addr 0xA2).
        let f = Frame::command(0xA2, 0x03, &[]);
        let bytes = f.to_bytes();
        assert_eq!(bytes, vec![0xFE, 0xFE, 0xA2, 0xE0, 0x03, 0xFD]);
        assert_eq!(Frame::parse(&bytes), Some(f));
    }

    #[test]
    fn parse_extracts_addresses_cmd_and_data() {
        // A frequency-report reply from the radio: FE FE E0 A2 03 <5 BCD> FD.
        let bytes = [
            0xFE, 0xFE, 0xE0, 0xA2, 0x03, 0x00, 0x00, 0x00, 0x45, 0x01, 0xFD,
        ];
        let f = Frame::parse(&bytes).unwrap();
        assert_eq!(f.to, 0xE0);
        assert_eq!(f.from, 0xA2);
        assert_eq!(f.cmd, 0x03);
        assert_eq!(f.data, vec![0x00, 0x00, 0x00, 0x45, 0x01]);
        assert_eq!(bcd_to_freq(&f.data), 145_000_000);
    }

    #[test]
    fn ack_and_nak_frames() {
        let ack = Frame::parse(&[0xFE, 0xFE, 0xE0, 0xA2, 0xFB, 0xFD]).unwrap();
        assert!(ack.is_ack() && !ack.is_nak());
        let nak = Frame::parse(&[0xFE, 0xFE, 0xE0, 0xA2, 0xFA, 0xFD]).unwrap();
        assert!(nak.is_nak() && !nak.is_ack());
    }

    #[test]
    fn parse_rejects_malformed() {
        assert!(Frame::parse(&[0xFE, 0xFE, 0xA2, 0xE0, 0xFD]).is_none()); // too short (no cmd)
        assert!(Frame::parse(&[0xFE, 0xA2, 0xE0, 0x03, 0x00, 0xFD]).is_none()); // one preamble
        assert!(Frame::parse(&[0xFE, 0xFE, 0xA2, 0xE0, 0x03, 0x00]).is_none()); // no terminator
    }

    #[test]
    fn freq_bcd_exact_byte_layout() {
        // Little-endian BCD, two digits per byte, LSB first.
        assert_eq!(freq_to_bcd(145_000_000), [0x00, 0x00, 0x00, 0x45, 0x01]);
        assert_eq!(freq_to_bcd(14_074_000), [0x00, 0x40, 0x07, 0x14, 0x00]);
        assert_eq!(freq_to_bcd(0), [0x00, 0x00, 0x00, 0x00, 0x00]);
    }

    /// A7711-9EX-2 PDF p. 17's layout at 10368.150 MHz, typed out: 1 Hz first, then the 100 GHz
    /// digit (0) over the 10 GHz digit (1) in the sixth byte. Below 10 GHz the sixth byte is 0.
    #[test]
    fn freq_bcd12_exact_byte_layout() {
        assert_eq!(
            freq_to_bcd12(10_368_150_000),
            [0x00, 0x00, 0x15, 0x68, 0x03, 0x01]
        );
        assert_eq!(
            freq_to_bcd12(10_000_000_000),
            [0x00, 0x00, 0x00, 0x00, 0x00, 0x01]
        );
        assert_eq!(
            freq_to_bcd12(145_000_000),
            [0x00, 0x00, 0x00, 0x45, 0x01, 0x00]
        );
        for hz in [10_368_150_000, 10_489_550_000, 10_499_999_999] {
            assert_eq!(bcd_to_freq(&freq_to_bcd12(hz)), hz, "round-trip {hz} Hz");
        }
    }

    #[test]
    fn freq_bcd_round_trips_across_the_band() {
        for hz in [
            0,
            1_800_000,
            14_074_000,
            50_313_000,
            145_000_000,
            432_100_000,
            1_296_000_000,
        ] {
            assert_eq!(bcd_to_freq(&freq_to_bcd(hz)), hz, "round-trip {hz} Hz");
        }
    }

    #[test]
    fn bcd_decode_tolerates_a_corrupt_nibble() {
        // A stray 0xAB nibble pair must not blow up the decode (defensive 0).
        assert_eq!(bcd_to_freq(&[0xAB, 0x00, 0x00, 0x00, 0x00]), 0);
    }

    #[test]
    fn splitter_yields_a_whole_frame() {
        let mut s = FrameSplitter::new();
        let out = s.push(&[0xFE, 0xFE, 0xE0, 0xA2, 0xFB, 0xFD]);
        assert_eq!(out.len(), 1);
        assert!(out[0].is_ack());
    }

    #[test]
    fn splitter_reassembles_a_frame_split_across_reads() {
        let mut s = FrameSplitter::new();
        assert!(s.push(&[0xFE, 0xFE, 0xE0]).is_empty()); // partial
        assert!(s.push(&[0xA2, 0x03, 0x00, 0x00]).is_empty()); // still partial
        let out = s.push(&[0x00, 0x45, 0x01, 0xFD]); // completes it
        assert_eq!(out.len(), 1);
        assert_eq!(bcd_to_freq(&out[0].data), 145_000_000);
    }

    #[test]
    fn splitter_resyncs_past_leading_garbage() {
        let mut s = FrameSplitter::new();
        let out = s.push(&[0x11, 0x22, 0xFE, 0xFE, 0xE0, 0xA2, 0xFB, 0xFD]);
        assert_eq!(out.len(), 1);
        assert!(out[0].is_ack());
    }

    #[test]
    fn splitter_returns_two_frames_from_one_chunk() {
        let mut s = FrameSplitter::new();
        let out = s.push(&[
            0xFE, 0xFE, 0xE0, 0xA2, 0xFB, 0xFD, // ack
            0xFE, 0xFE, 0xE0, 0xA2, 0x03, 0x00, 0x00, 0x00, 0x45, 0x01, 0xFD, // freq
        ]);
        assert_eq!(out.len(), 2);
        assert!(out[0].is_ack());
        assert_eq!(bcd_to_freq(&out[1].data), 145_000_000);
    }

    #[test]
    fn splitter_drops_our_own_echo() {
        let mut s = FrameSplitter::new();
        // The bus echoes our transmitted command (from == CONTROLLER 0xE0), then the
        // radio's reply (from == 0xA2) follows. Only the reply should surface.
        let echoed = Frame::command(0xA2, 0x03, &[]).to_bytes();
        let reply = [
            0xFE, 0xFE, 0xE0, 0xA2, 0x03, 0x00, 0x00, 0x00, 0x45, 0x01, 0xFD,
        ];
        let mut stream = echoed;
        stream.extend_from_slice(&reply);
        let out = s.push(&stream);
        assert_eq!(out.len(), 1, "echo dropped, only the radio's reply kept");
        assert_eq!(out[0].from, 0xA2);
    }

    /// A frame cut off before its `FD` (a byte lost on the line) and a new `FE FE`: the cut
    /// frame is dropped and the new one is read whole, not swallowed into one junk frame.
    #[test]
    fn splitter_restarts_on_a_new_preamble_before_the_end() {
        let ack = [0xFE, 0xFE, 0xE0, 0xA2, 0xFB, 0xFD];
        // In one read, and with the cut frame and the next one in separate reads.
        let cut = [0xFE, 0xFE, 0xE0, 0xA2, 0x03, 0x00, 0x00];
        let mut s = FrameSplitter::new();
        let out = s.push(&[&cut[..], &ack[..]].concat());
        assert_eq!(out.len(), 1, "{out:?}");
        assert!(out[0].is_ack(), "{out:?}");
        let mut s = FrameSplitter::new();
        assert!(s.push(&cut).is_empty());
        let out = s.push(&ack);
        assert_eq!(out.len(), 1, "{out:?}");
        assert!(out[0].is_ack(), "{out:?}");
        // A run of extra preamble bytes (`FE FE FE …`) ahead of a frame reads as that frame.
        let mut s = FrameSplitter::new();
        let out = s.push(&[&[0xFE; 5][..], &ack[2..]].concat());
        assert_eq!(out.len(), 1, "{out:?}");
        assert!(out[0].is_ack(), "{out:?}");
    }

    /// A frame left open past the cap, then a good frame: the good frame comes through whole,
    /// whether it arrives in the same read as the garbage or after it.
    #[test]
    fn splitter_delivers_the_frame_after_an_unended_one() {
        let reply = [
            0xFE, 0xFE, 0xE0, 0xA2, 0x03, 0x00, 0x00, 0x00, 0x45, 0x01, 0xFD,
        ];
        let garbage = vec![0x11u8; 3000];
        let mut s = FrameSplitter::new();
        let want = Frame::parse(&reply).unwrap();
        let out = s.push(&[&[0xFE, 0xFE][..], &garbage, &reply].concat());
        assert_eq!(out, vec![want.clone()]);
        let mut s = FrameSplitter::new();
        s.push(&[0xFE, 0xFE]);
        for chunk in garbage.chunks(512) {
            assert!(s.push(chunk).is_empty());
        }
        // The good frame split across reads, its preamble cut in half.
        assert!(s.push(&reply[..1]).is_empty());
        assert!(s.push(&reply[1..5]).is_empty());
        assert_eq!(s.push(&reply[5..]), vec![want]);
    }

    /// The minimal case the bounded property (`prop_civ_an_unended_frame_is_bounded`) found:
    /// `FE FE`, then 4,104 bytes with no `FD` in them. The splitter used to hold all of them, and
    /// any number more; now it holds no more than [`MAX_HELD`]. A radio does not send this; a bus
    /// with a fault, a wrong baud rate that never produces `FD`, or a network peer could.
    #[test]
    fn splitter_does_not_grow_without_bound_on_an_unended_frame() {
        let mut body = vec![0u8; 101];
        body.extend([48, 75, 163, 182, 20, 179, 108, 171, 233, 19, 193, 33, 165]);
        let mut s = FrameSplitter::new();
        s.push(&[PREAMBLE, PREAMBLE]);
        for _ in 0..36 {
            assert!(s.push(&body).is_empty());
        }
        assert!(s.buf.len() <= MAX_HELD, "holding {} bytes", s.buf.len());
    }

    /// A long burst of noise — open frames past the cap, new preambles cutting off old frames,
    /// read after read — logs ONE drop, and a good frame after it ends the burst, so the next
    /// burst logs one more.
    #[test]
    fn splitter_logs_one_drop_per_burst_of_noise() {
        let mut s = FrameSplitter::new();
        for _ in 0..50 {
            s.push(&[PREAMBLE, PREAMBLE]);
            s.push(&[0x11; 2000]);
            s.push(&[PREAMBLE, PREAMBLE, 0xE0, 0xA2, 0x03, 0x00]);
        }
        assert_eq!(s.drops_logged, 1);
        let ack = [PREAMBLE, PREAMBLE, 0xE0, 0xA2, OK, END];
        assert_eq!(s.push(&ack).len(), 1);
        s.push(&[PREAMBLE, PREAMBLE]);
        s.push(&[0x11; 2000]);
        assert_eq!(s.drops_logged, 2);
    }
}
