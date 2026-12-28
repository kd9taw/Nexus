//! What Nexus and `nexus-freedv` say to each other, over the program's stdin and stdout.
//!
//! This file uses the standard library only and holds both directions, so the side that starts the
//! program can take it as it is.
//!
//! # A frame
//!
//! Eight bytes, then the payload. All numbers are little-endian, all audio is 16-bit mono.
//!
//! | Bytes | What |
//! |---|---|
//! | 0 | type |
//! | 1 | always 0 |
//! | 2..4 | payload length, at most [`MAX_PAYLOAD`] |
//! | 4..8 | sequence number: the sender picks it, and every answer carries the number it answers |
//!
//! # To the program
//!
//! | Type | Payload | Answer |
//! |---|---|---|
//! | [`HELLO`], first and once | protocol version `u16`, widening `u8` (1 = speech at 48 kHz, 0 = at 16). Every version starts with the first two bytes, whatever follows: another version is told so in the [`FATAL`] | one [`READY`] |
//! | [`RX_AUDIO`] | 1 to 2048 samples from the radio at 8 kHz | any [`RX_SPEECH`], at most one [`RX_HEARD`], then exactly one [`RX_STATUS`]. During an over of our own: none, it is thrown away |
//! | [`RX_RESET`] | none | none. Forget the station: after a change of frequency. Not needed after an over of our own |
//! | [`TX_BEGIN`] | the callsign, 1 to 32 of `0-9 A-Z /` | none, or [`REFUSED`] |
//! | [`TX_SPEECH`] | 640 samples of speech at 16 kHz, 40 ms | one [`TX_MODEM`], or [`REFUSED`] |
//! | [`TX_END`] | none | one [`TX_EOO`], the last audio of the over, or [`REFUSED`] |
//! | [`PING`] | none | one [`PONG`], when everything sent before it has been dealt with |
//!
//! # From the program
//!
//! | Type | Payload |
//! |---|---|
//! | [`READY`] | 9 bytes and a text, see below |
//! | [`RX_STATUS`] | 10 bytes, see below |
//! | [`RX_SPEECH`] | 40 ms of decoded speech, 640 samples at 16 kHz or 1920 at 48 (see [`Ready::speech_rate`]) |
//! | [`RX_HEARD`] | a text heard under the signal, 1 to 32 of `0-9 A-Z /`. **Nobody has checked it**, and it can be the call of the station before: see "Whose call it is". It comes again about every 4.5 s for as long as a station sends |
//! | [`TX_MODEM`] | 320 samples at 8 kHz, 40 ms to put on the air |
//! | [`TX_EOO`] | 960 samples at 8 kHz, the end-of-over signal |
//! | [`REFUSED`] | one byte: [`BAD_CALL`], [`NO_OVER`] or [`OVER_RUNNING`] |
//! | [`PONG`] | two `u32`: how many [`RX_AUDIO`] and how many [`TX_SPEECH`] frames were thrown away since the start because this computer did not keep up |
//! | [`FATAL`] | a sentence. The program ends after it |
//!
//! Nothing is ever sent that does not answer a frame, [`FATAL`] apart.
//!
//! | [`READY`], bytes | What |
//! |---|---|
//! | 0..2 | protocol version, `u16` |
//! | 2, 3 | the RADE library's version, major and minor |
//! | 4 | 1: callsigns are sent and heard. 0: they are not |
//! | 5..9 | samples a second in [`RX_SPEECH`], `u32` |
//! | 9.. | the program's own version, text |
//!
//! | [`RX_STATUS`], bytes | What |
//! |---|---|
//! | 0 | bit 0: in sync. Bit 1: the over has ended. Bit 2: call uncertain. The others are 0; ignore them |
//! | 1 | `i8`, tuning: +1 the signal is too high to sync, -1 too low, 0 no hint |
//! | 2..6 | signal to noise in 3 kHz, dB, `f32` |
//! | 6..10 | Hz from where the signal should be, `f32` |
//!
//! [`Ready`] and [`Status`] say more about each.
//!
//! # Whose call it is
//!
//! * Noise makes up a text about once an hour, and it looks like a callsign.
//! * **It can be the call of the station before.** This is how the FreeDV library works. When the
//!   end-of-over signal of one station is not heard, and the next starts within about 1.7 s at nearly
//!   the same frequency, [`Status::in_sync`] can stay on right through. The first call then comes once
//!   or twice more, up to 8.4 s into the second station's over; the right one comes after about 5.4 s.
//!   Measured with the end lost: in 10 of 24 pairs of stations on the same frequency, 8 of 24 at 3 Hz
//!   apart, 2 of 24 at up to 40 Hz. With the end heard: in none of 72. Ends are often lost on weak
//!   signals: 1 of 11 at 0 dB, 6 of 11 at -2 dB.
//! * So `in_sync` staying on does not mean that it is the same station.
//! * [`Status::call_uncertain`] is set for 12 s when the signal was away for a moment, or its timing
//!   jumped, with `in_sync` still on. A text in the same answer, and one from before, may then be the
//!   station before's. Measured on runs that its limits were not chosen by: it was set for 97 of 111
//!   such wrong calls. **So a call without it can still be wrong**: the others came when the second
//!   station started within 0.4 s and nearly in step. It was set for none of 832 calls with the end
//!   heard, nor for any of 104 calls of one steady station down to -4 dB. One station that fades sets
//!   it too, often on a poor path: it means "cannot tell", never "wrong".
//!
//! # Too slow, too much, wrong
//!
//! * At most one second of audio waits in each direction. When more comes, all that waits in that
//!   direction is thrown away and counted in [`PONG`], and the newest is kept: late sound is no use.
//!   A frame thrown away gets no answer.
//! * At most [`MAX_WAITING`] frames wait, of all types together. When one more comes, **all the audio
//!   that waits is thrown away in both directions** and counted, so many tiny frames from the radio
//!   also cost the speech of an over. If [`MAX_WAITING`] still wait after that: [`FATAL`].
//! * A frame of an unknown type, of a length its type cannot have, or with byte 1 not 0, a second
//!   [`HELLO`], or another protocol version: [`FATAL`]. What came before the bad frame is answered
//!   first.
//! * [`FATAL`] itself says that it failed. Do not go by the exit code: it is 2 after that, but 0 when
//!   stdin is closed at that moment.
//!
//! # The end
//!
//! Closing the program's stdin ends it, at once, whatever it is doing and whether or not anybody
//! reads its stdout or its stderr. That is the only way to stop it politely and it needs no answer.
//! It also means that the program cannot outlive Nexus. (On Windows this is compiled and not yet run.)
//!
//! # Stderr
//!
//! A working program writes nothing there, however long it runs. What comes is for a person: the
//! words of a crash, or of a wrong argument. Nobody has to read it: the program then ends within a
//! second all the same.
//!
//! # Rules for the side that starts it
//!
//! The program has no clock and knows no radio.
//!
//! 1. **Every deadline is yours**: how long to wait for an answer, the transmit watchdog, and how long
//!    to hold the transmitter for the last audio.
//! 2. **Match answers by sequence number.** Drop one that is late or belongs to an over before.
//! 3. **There is no abort.** To stop transmitting, stop playing what comes back: then send [`TX_END`]
//!    and drop every answer up to its [`TX_EOO`], or close stdin. Up to one second of speech that
//!    already waits is answered first. To end an over as it should be, wait for the [`TX_EOO`] and only
//!    then close stdin: what still waits when it closes is not answered, and the last frame may come
//!    only in part.
//! 4. **An over lasts until [`TX_END`].** Until then [`RX_AUDIO`] gets no answer, so a forgotten
//!    [`TX_END`] is a receiver that stays silent.
//! 5. Do not wait for an answer that may never come: a frame thrown away has none, and only [`PONG`]
//!    counts it.
//! 6. Send radio audio in pieces of 20 or 40 ms, and none during an over.
//! 7. Send speech as it is spoken. After a stall of more than a second, all that waits goes at once,
//!    and the over has a hole.
//! 8. **Silence sent as speech is a signal of full strength**, about as strong as a voice.
//! 9. Show a station by [`Status::in_sync`], not by [`Status::over_ended`], which often never comes.
//!    After an end that was not heard, `in_sync` stays on for another 1.6 to 1.9 s.
//! 10. Show a call as heard, with its age, and take it away when `in_sync` goes off. Do not log or
//!     report it unless something else agrees. The doubt outlasts [`Status::call_uncertain`],
//!     which goes off after 12 s although nobody was heard again. Show a call as "heard once" until the
//!     same call was heard twice in answers without it, counted from when `in_sync` came on or
//!     `call_uncertain` was last on, whichever is later.

// Each side writes one direction and reads the other.
#![allow(dead_code)]

/// Changes when either side could misread the other.
pub const VERSION: u16 = 1;
pub const HEADER: usize = 8;
pub const MAX_PAYLOAD: usize = 4096;
/// Frames that may wait to be dealt with.
pub const MAX_WAITING: usize = 256;

pub const HELLO: u8 = 0x01;
pub const RX_AUDIO: u8 = 0x02;
pub const RX_RESET: u8 = 0x03;
pub const TX_BEGIN: u8 = 0x04;
pub const TX_SPEECH: u8 = 0x05;
pub const TX_END: u8 = 0x06;
pub const PING: u8 = 0x07;

pub const READY: u8 = 0x81;
pub const RX_STATUS: u8 = 0x82;
pub const RX_SPEECH: u8 = 0x83;
pub const RX_HEARD: u8 = 0x84;
pub const TX_MODEM: u8 = 0x85;
pub const TX_EOO: u8 = 0x86;
pub const REFUSED: u8 = 0x87;
pub const PONG: u8 = 0x88;
pub const FATAL: u8 = 0x89;

/// [`REFUSED`]: not a callsign the signal can carry. No over has begun.
pub const BAD_CALL: u8 = 1;
/// [`REFUSED`]: speech or an end without a [`TX_BEGIN`].
pub const NO_OVER: u8 = 2;
/// [`REFUSED`]: a second [`TX_BEGIN`]. The over that is running goes on.
pub const OVER_RUNNING: u8 = 3;

/// Samples of 16 kHz speech in a [`TX_SPEECH`], and of 8 kHz audio in its [`TX_MODEM`].
pub const SPEECH_SAMPLES: usize = 640;
pub const MODEM_SAMPLES: usize = 320;
/// Samples of 8 kHz audio in a [`TX_EOO`].
pub const EOO_SAMPLES: usize = 960;
/// The longest text the signal carries.
pub const MAX_CALL: usize = 32;

/// One frame, ready to write in one go.
pub fn frame(kind: u8, sequence: u32, payload: &[u8]) -> Vec<u8> {
    debug_assert!(payload.len() <= MAX_PAYLOAD);
    let mut out = Vec::with_capacity(HEADER + payload.len());
    out.extend([kind, 0]);
    out.extend((payload.len() as u16).to_le_bytes());
    out.extend(sequence.to_le_bytes());
    out.extend(payload);
    out
}

/// The type, payload length and sequence number in a header, or what is wrong with it. `fits` says
/// whether a type exists and may have that length: [`to_program`] or [`from_program`].
pub fn header(
    bytes: [u8; HEADER],
    fits: fn(u8, usize) -> bool,
) -> Result<(u8, usize, u32), String> {
    let [kind, zero, l0, l1, sequence @ ..] = bytes;
    let length = usize::from(u16::from_le_bytes([l0, l1]));
    if zero != 0 || length > MAX_PAYLOAD || !fits(kind, length) {
        return Err(format!(
            "bad frame: type {kind:#04x}, byte 1 {zero}, length {length}"
        ));
    }
    Ok((kind, length, u32::from_le_bytes(sequence)))
}

/// May a frame to the program have this type and payload length?
pub fn to_program(kind: u8, length: usize) -> bool {
    match kind {
        // The version comes first, in every version. What follows is looked at only in our own.
        HELLO => length >= 2,
        RX_AUDIO => length > 0 && length.is_multiple_of(2),
        // Any length: a wrong callsign is refused, not fatal.
        TX_BEGIN => true,
        TX_SPEECH => length == SPEECH_SAMPLES * 2,
        RX_RESET | TX_END | PING => length == 0,
        _ => false,
    }
}

/// May a frame from the program have this type and payload length?
pub fn from_program(kind: u8, length: usize) -> bool {
    match kind {
        READY => length >= Ready::FIXED,
        RX_STATUS => length == Status::BYTES,
        RX_SPEECH => length == SPEECH_SAMPLES * 2 || length == SPEECH_SAMPLES * 6,
        RX_HEARD => (1..=MAX_CALL).contains(&length),
        TX_MODEM => length == MODEM_SAMPLES * 2,
        TX_EOO => length == EOO_SAMPLES * 2,
        REFUSED => length == 1,
        PONG => length == 8,
        FATAL => true,
        _ => false,
    }
}

/// The signal carries 1 to [`MAX_CALL`] of these and nothing else. It does not say that the text
/// is a callsign.
pub fn can_be_carried(text: &[u8]) -> bool {
    (1..=MAX_CALL).contains(&text.len())
        && text
            .iter()
            .all(|c| matches!(c, b'0'..=b'9' | b'A'..=b'Z' | b'/'))
}

pub fn to_bytes(samples: &[i16]) -> Vec<u8> {
    samples.iter().flat_map(|s| s.to_le_bytes()).collect()
}

/// An odd last byte is left out; [`to_program`] and [`from_program`] let none through.
pub fn to_samples(bytes: &[u8]) -> Vec<i16> {
    bytes
        .chunks_exact(2)
        .map(|b| i16::from_le_bytes([b[0], b[1]]))
        .collect()
}

/// What the program is and can do: the payload of [`READY`].
#[derive(Clone, Debug, PartialEq)]
pub struct Ready {
    pub protocol: u16,
    /// rade_c's version, major and minor.
    pub library: (u8, u8),
    /// Does it send and hear callsigns? Without, [`TX_BEGIN`] still needs one.
    pub callsign: bool,
    /// Samples a second in [`RX_SPEECH`]: 48000, or 16000 without widening.
    pub speech_rate: u32,
    /// The program's own version.
    pub program: String,
}

impl Ready {
    const FIXED: usize = 9;

    pub fn encode(&self) -> Vec<u8> {
        let mut out = self.protocol.to_le_bytes().to_vec();
        out.extend([self.library.0, self.library.1, u8::from(self.callsign)]);
        out.extend(self.speech_rate.to_le_bytes());
        out.extend(self.program.as_bytes());
        out
    }

    pub fn decode(b: &[u8]) -> Option<Self> {
        let program = b.get(Self::FIXED..)?;
        Some(Self {
            protocol: u16::from_le_bytes([b[0], b[1]]),
            library: (b[2], b[3]),
            callsign: b[4] != 0,
            speech_rate: u32::from_le_bytes([b[5], b[6], b[7], b[8]]),
            program: String::from_utf8_lossy(program).into_owned(),
        })
    }
}

/// How reception stands after an [`RX_AUDIO`]: the payload of [`RX_STATUS`].
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Status {
    pub in_sync: bool,
    /// The over has ended: its end-of-over signal came, and then 0.8 s without the station. Said
    /// once for an over. **Do not wait for it**: noise often hides the signal, and it is not said
    /// when a station is heard again within the 0.8 s or after an [`RX_RESET`]. [`Self::in_sync`]
    /// goes at once.
    pub over_ended: bool,
    /// +1: the signal is too high in audio frequency to sync. -1: too low. 0: no hint.
    pub mistuned: i8,
    /// A text heard now, or shown from before, can be the call of the station before. See "Whose call
    /// it is" at the top of this file.
    pub call_uncertain: bool,
    /// Signal to noise in 3 kHz, in dB. 0 when not in sync.
    pub snr_db: f32,
    /// Hz from where the signal should be. 0 when not in sync.
    pub offset_hz: f32,
}

impl Status {
    const BYTES: usize = 10;

    pub fn encode(&self) -> Vec<u8> {
        let mut out = vec![
            u8::from(self.in_sync)
                | u8::from(self.over_ended) << 1
                | u8::from(self.call_uncertain) << 2,
            self.mistuned as u8,
        ];
        out.extend(self.snr_db.to_le_bytes());
        out.extend(self.offset_hz.to_le_bytes());
        out
    }

    pub fn decode(b: &[u8]) -> Option<Self> {
        let b: &[u8; Self::BYTES] = b.try_into().ok()?;
        Some(Self {
            in_sync: b[0] & 1 != 0,
            over_ended: b[0] & 2 != 0,
            call_uncertain: b[0] & 4 != 0,
            mistuned: b[1] as i8,
            snr_db: f32::from_le_bytes([b[2], b[3], b[4], b[5]]),
            offset_hz: f32::from_le_bytes([b[6], b[7], b[8], b[9]]),
        })
    }
}
