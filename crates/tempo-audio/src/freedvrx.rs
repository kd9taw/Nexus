//! FreeDV's receiver: the radio's audio to the program that decodes it ([`crate::freedv_proc`]), the
//! voice in it to the speaker, and what is known of the station to the screens.
//!
//! * **In.** A bounded copy of the receive audio from [`crate::rxtap`], whatever carries it: a sound
//!   card, a TCI program or a Flex. It does not pass the radio loop, which waits for the radio.
//! * **Out.** The headphone monitor's second way in ([`MonitorFeed`]), in place of the radio's own
//!   sound: the voice while a station is in sync and above the squelch, silence otherwise. It has the
//!   monitor's gates: off when the operator has it off or its device could transmit, mute while the
//!   radio is keyed. The band as it is comes back when the operator asks for it.
//! * **[`Link`]** carries what the operator asked for, and the status.
//!
//! **Nothing here can key a radio** or play into one. It has no radio, no engine and none of the
//! program's calls for an over, and a test holds it to that. The program has one modem for both ways,
//! so the radio loop borrows it for an over of our own ([`FreedvRx::program`]).
//!
//! **Nobody waits for this thread.** It exists only while FreeDV is Phone's mode, and so does the
//! program: one for all that time, because a new one forgets how often the last one failed. The radio
//! loop starts it, and hands the monitor's way in over and takes it back without waiting
//! ([`FreedvRx::tick`]).
//!
//! # What is shown is what is known now
//!
//! The program is asked how the station stands with every 20 ms of audio. When a second goes by
//! without an answer, or the program is not ready, there is no station and no call, whatever was said
//! last. The same at every change of radio, frequency or sound device, and during a transmission of
//! our own.
//!
//! **A call can be the wrong one** ("Whose call it is" in [`crate::freedv_proc::protocol`]): it counts
//! only when heard twice in one over without the program's doubt, and is a text for a list, never
//! logged, spotted or reported.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::time::{Duration, Instant};

use tempo_app::freedv_native::{
    FreedvHelper, FreedvNativeDto, FreedvNativeHeardDto, Link, Want, HEARD_CAP,
};

use crate::capture_resample::CaptureResampler;
use crate::freedv_proc::{
    protocol::Status, FreedvProc, Helper, NotSent, Received, Report, RxAnswer,
};
use crate::monitor::MonitorFeed;
use crate::receive_audio::{ReceiveAudioFeed, ReceiveAudioReader, MAX_MEDIA_AGE};

const POLL: Duration = Duration::from_millis(10);
/// The screens get news this often.
const SHOW: Duration = Duration::from_millis(50);
/// The program's rate for the radio's audio, and how much of it goes at a time: 20 ms.
pub(crate) const RADIO_RATE: u32 = 8_000;
const PIECE: usize = 160;
const PIECE_TIME: Duration = Duration::from_millis(20);
/// Radio audio that was lost on its way is silence of the same length for the program. It takes the
/// signal's 20 ms symbols in pairs: with one of them simply gone it pairs the wrong ones, without
/// noticing, for up to 12 s. It holds a station through a second of silence. After a longer loss than
/// this the station is looked for afresh.
const MOST_SILENCE_MS: usize = 1_000;
/// So much of what waits goes to the program in one step: it throws away what comes too fast.
const MOST_AT_ONCE: usize = 5 * PIECE;
/// Quiet audio is raised to this level before the program gets it, by [`MOST_DB`] at most. The program
/// raises it by 20 dB itself and no more: below that the voice breaks up however good the signal is.
const AIM_DBFS: f32 = -20.0;
const MOST_DB: f32 = 40.0;
/// How much of the way to where it should be the gain goes with each piece: down, most of it in 0.1 s,
/// and up, in 1 s. In dB, so that a crash of static hardly moves it.
const QUICK: f32 = 0.2;
const SLOW: f32 = 0.02;
/// What the RX Level meter reads at full scale.
const METER_DB: f32 = 90.3;
/// At most one line for the diagnostic file in so long.
const LINE: Duration = Duration::from_secs(60);
/// Without a status for so long nothing is known of a station.
const SILENT: Duration = Duration::from_secs(1);
/// How much each status moves the signal shown: most of a change in about half a second.
const SMOOTH: f32 = 0.05;
/// An open squelch closes only so many dB below its level, or it chatters on a signal just there.
const SQUELCH_HOLD_DB: f32 = 1.0;
/// The rate of the recordings.
const REC_RATE: u32 = 12_000;
/// The voice comes in pieces, some of them late. So much waits before it is written, 100 ms as in the
/// monitor, or each late piece would leave a hole.
const REC_WAITS: usize = REC_RATE as usize / 10;
/// No more is kept than the radio loop could ask for after the longest time that it stands still.
const REC_MOST: usize = 30 * REC_RATE as usize;

/// The decoded voice on its way to the recordings: REC's file, and that of a logged contact.
#[derive(Default)]
struct Rec {
    /// This voice is what the operator hears.
    on: bool,
    /// Enough waited, and it is being written until there is no more.
    flows: bool,
    /// At [`REC_RATE`].
    voice: VecDeque<f32>,
}
/// So many statuses in sync, 15 s, and no call: the radio may be tuned wrong. The call is sent every 4.5 s.
/// Measured, a signal tuned right brings it at one of the first three times, so within 13.5 s, also a weak
/// one: 5 of 3,456 weak, fading or broken overs took longer than 15 s, and 455 longer than 12.
const OVERDUE: u32 = 750;

/// The radio loop's end of it.
pub struct FreedvRx {
    link: Arc<Link>,
    audio: Arc<ReceiveAudioFeed>,
    /// Starts the program: a test has its own.
    start: fn() -> FreedvProc,
    thread: Option<std::thread::JoinHandle<()>>,
    stop: Arc<AtomicBool>,
    /// The monitor's way in while it is FreeDV's. It is written to only under this lock, so who holds
    /// the lock and finds nothing there knows that nothing more comes.
    speaker: Arc<Mutex<Option<MonitorFeed>>>,
    held: Option<MonitorFeed>,
    /// The thread's, and gone when it ends.
    program: Arc<Mutex<Weak<FreedvProc>>>,
    /// Between the thread and [`Self::for_rec`]. Held only to copy samples.
    rec: Arc<Mutex<Rec>>,
}

impl FreedvRx {
    pub fn new(link: Arc<Link>, audio: Arc<ReceiveAudioFeed>) -> Self {
        Self::with(link, audio, || FreedvProc::start(true))
    }

    pub(crate) fn with(
        link: Arc<Link>,
        audio: Arc<ReceiveAudioFeed>,
        start: fn() -> FreedvProc,
    ) -> Self {
        Self {
            link,
            audio,
            start,
            thread: None,
            stop: Arc::default(),
            speaker: Arc::default(),
            held: None,
            program: Arc::default(),
            rec: Arc::default(),
        }
    }

    /// The program while FreeDV is in use. Not to be kept: the last one to let go of it ends it.
    pub fn program(&self) -> Option<Arc<FreedvProc>> {
        let program = self.program.lock().unwrap_or_else(|e| e.into_inner());
        program.upgrade()
    }

    /// The monitor's way in is FreeDV's, or is to be: no other source may take it.
    pub fn has_speaker(&self) -> bool {
        self.held.is_some() || self.link.wants_speaker()
    }

    /// Every tick of the radio loop. `feed` is the monitor's way in as it is now, `free` that no other
    /// source has it. Waits for nothing.
    pub fn tick(&mut self, feed: Option<MonitorFeed>, free: bool) {
        if self.link.selected() && self.thread.as_ref().is_none_or(|t| t.is_finished()) {
            self.start_thread();
        }
        let feed = feed.filter(|_| self.link.wants_speaker());
        if let Some(held) = &self.held {
            if feed.as_ref().is_some_and(|f| f.is(held)) {
                held.set_active(true);
                return;
            }
            // Being written to at this moment: the next tick will do.
            let Ok(mut speaker) = self.speaker.try_lock() else {
                return;
            };
            *speaker = None;
            held.set_active(false);
            self.held = None;
            return;
        }
        if let Some(feed) = feed.filter(|_| free) {
            if let Ok(mut speaker) = self.speaker.try_lock() {
                feed.set_active(true);
                *speaker = Some(feed.clone());
                self.held = Some(feed);
            }
        }
    }

    /// Once in every tick of the radio loop, for all recordings together: what they have in place of
    /// `samples` of the radio's audio. It is the decoded voice, and silence where there is none, so that
    /// a recording is as long as it took. `None`: the radio's audio itself, which is what the operator
    /// hears then, or what comes in during a transmission of our own.
    pub fn for_rec(&self, samples: usize) -> Option<Vec<f32>> {
        let heard = self.link.wants_speaker() && !self.link.want().own_tx;
        let mut rec = self.rec.lock().unwrap_or_else(|e| e.into_inner());
        if !heard {
            *rec = Rec::default();
            return None;
        }
        rec.on = true;
        let mut out = Vec::with_capacity(samples);
        if !rec.flows && rec.voice.len() >= REC_WAITS {
            rec.flows = true;
            // It began in the course of this time, not with it.
            let before = samples.saturating_sub(rec.voice.len() - REC_WAITS);
            out.resize(before, 0.0);
        }
        if rec.flows {
            let some = (samples - out.len()).min(rec.voice.len());
            out.extend(rec.voice.drain(..some));
            rec.flows = out.len() == samples;
        }
        out.resize(samples, 0.0);
        Some(out)
    }

    fn start_thread(&mut self) {
        let (link, audio, speaker) = (self.link.clone(), self.audio.clone(), self.speaker.clone());
        let (stop, start, program) = (self.stop.clone(), self.start, self.program.clone());
        let rec = self.rec.clone();
        let named = std::thread::Builder::new().name("freedv-rx".into());
        // Refused by the system: the next tick asks again.
        self.thread = named
            .spawn(move || {
                let mut rx = Receiver::new(start(), link.clone(), audio, speaker);
                rx.rec = rec;
                *program.lock().unwrap_or_else(|e| e.into_inner()) = Arc::downgrade(&rx.proc);
                while link.selected() && !stop.load(Ordering::Relaxed) {
                    rx.step(Instant::now(), now_unix());
                    std::thread::sleep(POLL);
                }
            })
            .ok();
    }
}

impl Drop for FreedvRx {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(held) = &self.held {
            held.set_active(false);
        }
    }
}

fn now_unix() -> i64 {
    let since = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH);
    since.map_or(0, |d| d.as_secs() as i64)
}

/// The thread's own.
struct Receiver {
    proc: Arc<FreedvProc>,
    link: Arc<Link>,
    audio: Arc<ReceiveAudioFeed>,
    reader: Option<(ReceiveAudioReader, CaptureResampler)>,
    /// Radio audio at [`RADIO_RATE`]: less than a [`PIECE`], or what is over [`MOST_AT_ONCE`] as well.
    waiting: Vec<f32>,
    boost: Boost,
    tally: Tally,
    speaker: Arc<Mutex<Option<MonitorFeed>>>,
    /// From the program's rate to the monitor's, and both rates.
    voice: Option<((u32, u32), CaptureResampler)>,
    /// The voice for the recordings, and from the program's rate to [`REC_RATE`].
    rec: Arc<Mutex<Rec>>,
    rec_voice: Option<(u32, CaptureResampler)>,
    /// The radio and the frequency of the last step.
    place: (u32, u64),
    /// The program still has to forget the station before.
    reset: bool,
    last_step: Option<Instant>,
    last_shown: Option<Instant>,
    station: Station,
}

impl Receiver {
    fn new(
        proc: FreedvProc,
        link: Arc<Link>,
        audio: Arc<ReceiveAudioFeed>,
        speaker: Arc<Mutex<Option<MonitorFeed>>>,
    ) -> Self {
        let station = Station {
            heard: link.heard(),
            callsigns: true,
            ..Station::default()
        };
        // What the feed lost before is not this receiver's.
        let tally = Tally {
            seen: (audio.lost(), 0, None),
            ..Tally::default()
        };
        Self {
            proc: Arc::new(proc),
            link,
            audio,
            reader: None,
            waiting: Vec::new(),
            boost: Boost { db: MOST_DB },
            tally,
            speaker,
            voice: None,
            rec: Arc::default(),
            rec_voice: None,
            place: (0, 0),
            reset: false,
            last_step: None,
            last_shown: None,
            station,
        }
    }

    fn step(&mut self, now: Instant, unix: i64) {
        let want = self.link.want();
        if self.link.take_start_again() {
            self.proc.start_again();
        }
        let place = (want.radio, want.dial_hz);
        if std::mem::replace(&mut self.place, place) != place {
            self.forget();
        }
        if want.listen && !want.own_tx {
            // Audio is kept for so long. What came before that has been lost.
            if self.last_step.is_some_and(|t| now - t >= MAX_MEDIA_AGE) {
                self.station.gaps.push_back(now);
            }
            self.last_step = Some(now);
            self.hear(now);
        } else if self.last_step.take().is_some() {
            self.reader = None;
            self.forget();
        }
        if self.reset && self.proc.rx_reset().is_ok() {
            self.reset = false;
        }
        for answer in self.proc.take_received() {
            for voice in self.station.answer(answer, &want, now, unix) {
                self.play(&voice);
                self.keep(&voice);
            }
        }
        let report = self.proc.report();
        self.count(&report);
        if let Some(line) = self.tally.line(now) {
            self.proc.note(&line);
        }
        self.station.look(now, &report);
        if self.last_shown.is_none_or(|t| now - t >= SHOW) {
            self.last_shown = Some(now);
            self.link.show(self.station.shown(&report));
        }
    }

    /// Another station, or none: nothing of the one before stays, here, in the program or on its way
    /// to the speaker.
    fn forget(&mut self) {
        self.waiting.clear();
        self.reset = true;
        self.station.forget();
        if let Ok(speaker) = self.speaker.lock() {
            speaker.iter().for_each(MonitorFeed::request_flush);
        }
        self.rec().voice.clear();
    }

    /// The radio's audio since the last step, to the program.
    fn hear(&mut self, now: Instant) {
        if self.reader.is_none() {
            let source = self.audio.source();
            self.reader = source.and_then(|s| {
                let reader = self.audio.subscribe(s).ok()?;
                Some((reader, CaptureResampler::new(s.rate, RADIO_RATE)))
            });
        }
        let Some((reader, resampler)) = &mut self.reader else {
            return;
        };
        let mut afresh = false;
        let gone = loop {
            match reader.read(now) {
                Ok(Some(block)) => {
                    if block.missing <= block.source.rate as usize * MOST_SILENCE_MS / 1_000 {
                        let silence = vec![0.0; block.missing];
                        self.waiting.extend(resampler.process(&silence));
                    } else {
                        self.waiting.clear();
                        afresh = true;
                    }
                    self.waiting.extend(resampler.process(&block.samples));
                }
                Ok(None) => break false,
                Err(_) => break true,
            }
        };
        // Another sound device, or another radio's: another station.
        if gone {
            self.reader = None;
            self.forget();
            return;
        }
        if afresh {
            let after = std::mem::take(&mut self.waiting);
            self.forget();
            self.waiting = after;
        }
        let whole = (self.waiting.len() / PIECE * PIECE).min(MOST_AT_ONCE);
        for piece in self.waiting.drain(..whole).as_slice().chunks(PIECE) {
            self.tally.piece(piece, self.station.in_sync, self.boost.db);
            let piece = self.boost.raise(piece);
            // Refused, it is lost and nothing is answered, which [`Station::look`] notices. Before the
            // program has forgotten the station it gets nothing at all.
            if !self.reset || self.proc.rx_reset().is_ok() {
                self.reset = false;
                if self.proc.rx_audio(&piece) == Err(NotSent::Behind) {
                    self.tally.lost += PIECE_TIME;
                    // For seconds by now: no silence makes up for that.
                    self.reset = true;
                }
            }
            self.station.asked_since.get_or_insert(now);
        }
    }

    /// What was lost since the last step.
    fn count(&mut self, report: &Report) {
        let speaker = self.speaker.lock().ok();
        let speaker = speaker.as_ref().and_then(|s| s.as_ref());
        let before = self.tally.seen;
        // Without a speaker nothing is played, and it comes back with the counts that it had. Those that
        // it first comes with are not this receiver's.
        let played = speaker.map(MonitorFeed::lapses).or(before.2);
        let (dry, skipped) = played.unwrap_or_default();
        let (was_dry, was_skipped) = before.2.or(played).unwrap_or_default();
        let rate = speaker.map_or(1, MonitorFeed::rate);
        let now = (self.audio.lost(), report.lost[0], played);
        self.tally.seen = now;
        // Another program or another monitor counts from nothing.
        let t = &mut self.tally;
        t.lost += now.0.saturating_sub(before.0);
        t.thrown += PIECE_TIME * now.1.saturating_sub(before.1);
        t.skipped += Duration::from_secs(skipped.saturating_sub(was_skipped).into()) / rate;
        // The speaker is empty after every over as well.
        if self.station.in_sync && self.station.squelch_open {
            t.dry += dry.saturating_sub(was_dry);
        }
    }

    fn rec(&self) -> std::sync::MutexGuard<'_, Rec> {
        self.rec.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// For the recordings, whether the speaker is on or not.
    fn keep(&mut self, voice: &[i16]) {
        let Some(rate) = self.proc.report().ready.map(|r| r.speech_rate) else {
            return;
        };
        if !self.rec().on {
            return;
        }
        if self.rec_voice.as_ref().is_none_or(|(r, _)| *r != rate) {
            self.rec_voice = Some((rate, CaptureResampler::full_band(rate, REC_RATE)));
        }
        if let Some((_, resampler)) = &mut self.rec_voice {
            let voice = resampler.process(&to_f32(voice));
            let mut rec = self.rec();
            // It may have changed meanwhile.
            if rec.on {
                rec.voice.extend(voice);
                let over = rec.voice.len().saturating_sub(REC_MOST);
                rec.voice.drain(..over);
            }
        }
    }

    /// Into the monitor, if it is ours and would play it.
    fn play(&mut self, voice: &[i16]) {
        let Some(rate) = self.proc.report().ready.map(|r| r.speech_rate) else {
            return;
        };
        let Ok(speaker) = self.speaker.lock() else {
            return;
        };
        let Some(feed) = speaker.as_ref().filter(|f| f.open()) else {
            return;
        };
        let rates = (rate, feed.rate());
        if self.voice.as_ref().is_none_or(|(r, _)| *r != rates) {
            self.voice = Some((rates, CaptureResampler::full_band(rates.0, rates.1)));
        }
        if let Some((_, resampler)) = &mut self.voice {
            feed.push(&resampler.process(&to_f32(voice)));
        }
    }
}

fn to_f32(voice: &[i16]) -> Vec<f32> {
    voice.iter().map(|s| f32::from(*s) / 32_768.0).collect()
}

/// Makes quiet audio louder for the program, and for nobody else. Never quieter, and never so loud that
/// it is cut off.
struct Boost {
    db: f32,
}

impl Boost {
    fn raise(&mut self, piece: &[f32]) -> Vec<i16> {
        let wanted = (AIM_DBFS - dbfs(power(piece))).clamp(0.0, MOST_DB);
        let part = if wanted < self.db { QUICK } else { SLOW };
        self.db += (wanted - self.db) * part;
        let peak = piece.iter().fold(0f32, |most, s| most.max(s.abs()));
        let gain = 10f32.powf(self.db / 20.0).min(1.0 / peak).max(1.0);
        let to_i16 = |s: &f32| ((s * gain).clamp(-1.0, 1.0) * 32_767.0) as i16;
        piece.iter().map(to_i16).collect()
    }
}

/// The mean of the squares.
fn power(piece: &[f32]) -> f32 {
    piece.iter().map(|s| s * s).sum::<f32>() / piece.len().max(1) as f32
}

fn dbfs(power: f32) -> f32 {
    power.max(1e-12).ln() * 10.0 / std::f32::consts::LN_10
}

/// Why a voice was choppy, for the diagnostic file: what was lost since the last line, and how loud the
/// radio's audio was.
#[derive(Default)]
struct Tally {
    since: Option<Instant>,
    /// Radio audio that did not reach the program, and that the program threw away.
    lost: Duration,
    thrown: Duration,
    /// How often the speaker ran out of voice while a station was heard, and voice that it skipped.
    dry: u32,
    skipped: Duration,
    /// Of the radio's audio, without a station and with one: the sum of the pieces' power, how many, and
    /// the most that one was raised.
    audio: [(f64, u32, f32); 2],
    /// The feed's, the program's and the monitor's own counts at the last step; the monitor's once it
    /// has been there.
    seen: (Duration, u32, Option<(u32, u32)>),
}

impl Tally {
    fn piece(&mut self, piece: &[f32], station: bool, raised: f32) {
        let (sum, pieces, most) = &mut self.audio[usize::from(station)];
        *sum += f64::from(power(piece));
        *pieces += 1;
        *most = most.max(raised);
    }

    /// Once a minute, when a station was heard or something was lost.
    fn line(&mut self, now: Instant) -> Option<String> {
        if now - *self.since.get_or_insert(now) < LINE {
            return None;
        }
        let next = Self {
            since: Some(now),
            seen: self.seen,
            ..Self::default()
        };
        let t = std::mem::replace(self, next);
        let station = t.audio[1].1 > 0;
        let nothing = (t.lost + t.thrown + t.skipped).is_zero() && t.dry == 0;
        if nothing && !station {
            return None;
        }
        let (sum, pieces, most) = t.audio[usize::from(station)];
        let level = dbfs((sum / f64::from(pieces.max(1))) as f32) + METER_DB;
        Some(format!(
            "last minute, {}: receive level {level:.0} dB, raised by up to {most:.0} dB; receive audio \
             lost before the program {} ms, in it {} ms; speaker ran empty {} times, skipped {} ms",
            if station { "a station heard" } else { "no station" },
            t.lost.as_millis(),
            t.thrown.as_millis(),
            t.dry,
            t.skipped.as_millis(),
        ))
    }
}

/// The call of the over being received.
struct Call {
    text: String,
    /// How often heard without doubt since the station came, or since the last doubt.
    clean: u32,
    /// The same from an over before this one, 0 when it was not sure then.
    before: u32,
}

/// What is known of the station, from the program's answers alone. No clock and no program of its own.
#[derive(Default)]
struct Station {
    in_sync: bool,
    snr_db: f32,
    offset_hz: f32,
    mistuned: i8,
    squelch_open: bool,
    /// Statuses in sync without a break.
    synced: u32,
    call: Option<Call>,
    /// The call of the over that ended last, if it was sure.
    ended_call: Option<String>,
    over_ended: Option<(i64, Option<String>)>,
    /// Speech whose status has not come yet, and what it answers.
    speech: Vec<(u32, Vec<i16>)>,
    last_status: Option<Instant>,
    /// Audio has been given since then, and no status has come.
    asked_since: Option<Instant>,
    not_answering: bool,
    callsigns: bool,
    /// When this computer did not keep up.
    gaps: VecDeque<Instant>,
    lost: u32,
    heard: Vec<FreedvNativeHeardDto>,
}

impl Station {
    /// Take one answer. What comes back is speech to play: it is known only now to be a station's.
    fn answer(&mut self, a: RxAnswer, want: &Want, now: Instant, unix: i64) -> Vec<Vec<i16>> {
        // From before a transmission of our own, or before another screen was opened.
        if !want.listen || want.own_tx {
            return Vec::new();
        }
        match a.what {
            Received::Speech(s) => self.speech.push((a.asked, s)),
            Received::Heard { text, uncertain } => self.heard_call(text, uncertain, want, unix),
            Received::Status(s) => {
                self.status(&s, want, now, unix);
                let mut speech = std::mem::take(&mut self.speech);
                speech.retain(|(asked, _)| *asked == a.asked);
                if self.in_sync && self.squelch_open {
                    return speech.into_iter().map(|(_, s)| s).collect();
                }
            }
        }
        Vec::new()
    }

    fn status(&mut self, s: &Status, want: &Want, now: Instant, unix: i64) {
        self.last_status = Some(now);
        self.asked_since = None;
        if s.call_uncertain {
            if let Some(call) = &mut self.call {
                call.clean = 0;
            }
            self.write_down();
        }
        if s.in_sync {
            let smooth = if self.in_sync { SMOOTH } else { 1.0 };
            self.snr_db += (s.snr_db - self.snr_db) * smooth;
            self.offset_hz += (s.offset_hz - self.offset_hz) * smooth;
        } else {
            let call = self.call.take().filter(|c| c.clean >= 2);
            if self.in_sync {
                self.ended_call = call.map(|c| c.text);
            }
        }
        self.in_sync = s.in_sync;
        self.synced = if s.in_sync {
            self.synced.saturating_add(1)
        } else {
            0
        };
        self.mistuned = if s.in_sync { 0 } else { s.mistuned };
        let hold = if self.squelch_open {
            SQUELCH_HOLD_DB
        } else {
            0.0
        };
        self.squelch_open = s.in_sync
            && want
                .squelch_db
                .is_none_or(|level| self.snr_db >= level - hold);
        if s.over_ended {
            self.over_ended = Some((unix, self.ended_call.take()));
        }
    }

    fn heard_call(&mut self, text: String, uncertain: bool, want: &Want, unix: i64) {
        let at = self.heard.iter().position(|h| h.call == text);
        let row = at.map(|i| self.heard.remove(i));
        if self.call.as_ref().is_none_or(|c| c.text != text) {
            let sure = row.as_ref().filter(|h| !h.uncertain && h.times >= 2);
            self.call = Some(Call {
                text: text.clone(),
                clean: 0,
                before: sure.map_or(0, |h| h.times),
            });
        }
        if let Some(call) = self.call.as_mut().filter(|_| !uncertain) {
            call.clean += 1;
        }
        let row = FreedvNativeHeardDto {
            call: text,
            snr_db: row.map_or(self.snr_db, |h| h.snr_db.max(self.snr_db)),
            last_unix: unix,
            times: 1,
            uncertain,
            frequency_hz: Some(want.dial_hz),
        };
        self.heard.insert(0, row);
        self.heard.truncate(HEARD_CAP);
        self.write_down();
    }

    /// How sure the call being received is, into its row of the list.
    fn write_down(&mut self) {
        let Some(call) = &self.call else { return };
        if let Some(row) = self.heard.iter_mut().find(|h| h.call == call.text) {
            let times = call.clean.max(call.before);
            (row.times, row.uncertain) = (times.max(1), times == 0);
        }
    }

    /// Is what was said last still true?
    fn look(&mut self, now: Instant, report: &Report) {
        let old = |t: &Option<Instant>| t.is_some_and(|t| now - t >= SILENT);
        let ready = report.helper == Helper::Ready;
        if let Some(about) = &report.ready {
            self.callsigns = about.callsign;
        }
        if !ready {
            self.asked_since = None;
        }
        self.not_answering = old(&self.asked_since);
        if !ready || self.not_answering || old(&self.last_status) {
            self.lose();
        }
        // It counts from nothing again after a new start.
        if report.lost[0] > self.lost {
            self.gaps.push_back(now);
        }
        self.lost = report.lost[0];
        let minute = Duration::from_secs(60);
        while self.gaps.front().is_some_and(|t| now - *t >= minute) {
            self.gaps.pop_front();
        }
    }

    /// No station is known, and no call.
    fn lose(&mut self) {
        (self.in_sync, self.squelch_open, self.mistuned) = (false, false, 0);
        self.synced = 0;
        (self.call, self.ended_call) = (None, None);
        self.speech.clear();
    }

    fn forget(&mut self) {
        self.lose();
        self.over_ended = None;
        self.asked_since = None;
    }

    fn shown(&self, report: &Report) -> FreedvNativeDto {
        let helper = match report.helper {
            Helper::Off => FreedvHelper::Off,
            Helper::Starting => FreedvHelper::Starting,
            Helper::Ready if self.not_answering => FreedvHelper::NotAnswering,
            Helper::Ready => FreedvHelper::Ready,
            Helper::Restarting => FreedvHelper::Restarting,
            Helper::GaveUp => FreedvHelper::GaveUp,
            Helper::Absent => FreedvHelper::Absent,
        };
        let down = matches!(report.helper, Helper::Restarting | Helper::GaveUp);
        let ended = self.over_ended.as_ref();
        FreedvNativeDto {
            helper,
            retry_in_secs: report.retry_in_secs,
            attempt: (down && report.attempt > 0).then_some(report.attempt),
            last_words: (down && !report.last_words.is_empty()).then(|| report.last_words.clone()),
            callsigns: self.callsigns,
            in_sync: self.in_sync,
            snr_db: self.in_sync.then_some(self.snr_db),
            offset_hz: self.in_sync.then_some(self.offset_hz),
            mistuned: self.mistuned,
            call_overdue: self.callsigns && self.call.is_none() && self.synced >= OVERDUE,
            over_ended_unix: ended.map(|(at, _)| *at),
            over_ended_call: ended.and_then(|(_, call)| call.clone()),
            squelch_open: self.squelch_open,
            live_call: self.call.as_ref().map(|c| c.text.clone()),
            live_call_sure: self.call.as_ref().is_some_and(|c| c.clean >= 2),
            heard: self.heard.clone(),
            gaps_last_minute: self.gaps.len() as u32,
            ..Default::default()
        }
    }
}

#[cfg(test)]
mod tests;
