//! Voice-keyer WAV I/O — read/write 12 kHz mono message files for the phone keyer.
//! Pure (hound + the linear resampler), no audio device: the keyer plays these through
//! the SAME TX path the soundcard CW keyer uses (see `service.rs`), so messages are
//! stored mono at the modem rate and handed straight to `backend.play()`.

use crate::resample::resample_linear;
use crate::sound_file::{MAX_CHANNELS, MAX_RATE, MIN_RATE};
use std::path::Path;

/// The modem/keyer sample rate. Voice messages are stored mono at this rate so playback
/// hands them straight to the backend (which resamples to the device's rate).
pub const VOICE_RATE: u32 = 12_000;

/// The longest file read as a voice message, in seconds. A message is a CQ or an exchange,
/// seconds long; ten minutes leaves room for any recording an operator means to send while
/// bounding what a file's header can make the reader decode and hold.
pub const MAX_VOICE_SECONDS: u32 = 600;

/// Write 12 kHz mono samples to a 16-bit PCM WAV at `path` (parent dirs created).
pub fn write_wav_12k(path: impl AsRef<Path>, samples: &[f32]) -> std::io::Result<()> {
    if let Some(dir) = path.as_ref().parent() {
        std::fs::create_dir_all(dir)?;
    }
    let w = hound::WavWriter::create(path, message_spec()).map_err(to_io)?;
    write_message(w, samples)
}

/// 12 kHz mono samples as a 16-bit PCM WAV, whole, in memory: a message recorded on a computer
/// driving the shack reaches the shack as these bytes, which it reads as it reads any import.
pub fn wav_12k(samples: &[f32]) -> std::io::Result<Vec<u8>> {
    let mut bytes = std::io::Cursor::new(Vec::new());
    let w = hound::WavWriter::new(&mut bytes, message_spec()).map_err(to_io)?;
    write_message(w, samples)?;
    Ok(bytes.into_inner())
}

/// How a voice message is written: mono, at [`VOICE_RATE`], 16-bit PCM.
fn message_spec() -> hound::WavSpec {
    hound::WavSpec {
        channels: 1,
        sample_rate: VOICE_RATE,
        bits_per_sample: 16,
        sample_format: hound::SampleFormat::Int,
    }
}

fn write_message<W: std::io::Write + std::io::Seek>(
    mut w: hound::WavWriter<W>,
    samples: &[f32],
) -> std::io::Result<()> {
    for &s in samples {
        let v = (s.clamp(-1.0, 1.0) * i16::MAX as f32) as i16;
        w.write_sample(v).map_err(to_io)?;
    }
    w.finalize().map_err(to_io)
}

/// Atomically write a 12 kHz mono WAV: write a sibling temp then rename into place, so a
/// failed/interrupted write (disk full, permissions) never corrupts an existing recording.
pub fn write_wav_12k_atomic(path: impl AsRef<Path>, samples: &[f32]) -> std::io::Result<()> {
    let path = path.as_ref();
    let tmp = path.with_extension("wav.partial");
    write_wav_12k(&tmp, samples)?;
    std::fs::rename(&tmp, path)
}

/// Read a WAV at `path`, downmix to mono, and resample to 12 kHz f32 in [-1, 1].
/// Accepts the channel counts and sample rates a sound file may have (1 to [`MAX_CHANNELS`],
/// [`MIN_RATE`] to [`MAX_RATE`]) and int|float format, so an operator can import a 48 kHz stereo
/// recording made elsewhere and it just works. Anything else, or a file longer than
/// [`MAX_VOICE_SECONDS`], is refused with `InvalidData` and a reason the operator can read: the
/// header is checked before a sample is decoded, because a file claiming 1 sample a second would
/// otherwise be stretched 12,000 times over, and that allocation failing closes the program.
pub fn read_wav_12k(path: impl AsRef<Path>) -> std::io::Result<Vec<f32>> {
    let mut r = hound::WavReader::open(path).map_err(to_io)?;
    let spec = r.spec();
    if !(MIN_RATE..=MAX_RATE).contains(&spec.sample_rate) {
        return Err(refused(format!(
            "its sample rate of {} Hz is outside {MIN_RATE}–{MAX_RATE} Hz",
            spec.sample_rate
        )));
    }
    if !(1..=MAX_CHANNELS).contains(&spec.channels) {
        return Err(refused(format!(
            "it has {} channels; a voice message may have 1 to {MAX_CHANNELS}",
            spec.channels
        )));
    }
    if u64::from(r.duration()) > u64::from(spec.sample_rate) * u64::from(MAX_VOICE_SECONDS) {
        return Err(refused(format!(
            "it is longer than {} minutes",
            MAX_VOICE_SECONDS / 60
        )));
    }
    let ch = spec.channels.max(1) as usize;
    // Propagate a per-sample read error (a truncated/garbled data chunk) rather than
    // silently dropping it — otherwise a corrupt import becomes a quietly-shortened
    // recording that later transmits clipped on the air.
    let interleaved: Vec<f32> = match spec.sample_format {
        hound::SampleFormat::Float => r
            .samples::<f32>()
            .collect::<Result<Vec<_>, _>>()
            .map_err(to_io)?,
        hound::SampleFormat::Int => {
            let max = (1i64 << (spec.bits_per_sample.max(1) - 1)) as f32;
            r.samples::<i32>()
                .collect::<Result<Vec<_>, _>>()
                .map_err(to_io)?
                .into_iter()
                .map(|v| v as f32 / max)
                .collect()
        }
    };
    let mono: Vec<f32> = if ch <= 1 {
        interleaved
    } else {
        interleaved
            .chunks(ch)
            .map(|f| f.iter().sum::<f32>() / ch as f32)
            .collect()
    };
    Ok(resample_linear(&mono, spec.sample_rate, VOICE_RATE))
}

/// A file whose header is not one a voice message can have.
fn refused(why: String) -> std::io::Error {
    std::io::Error::new(std::io::ErrorKind::InvalidData, why)
}

fn to_io(e: hound::Error) -> std::io::Error {
    std::io::Error::other(e)
}

/// A streaming WAV sink for LONG recordings (a whole QSO) — writes 12 kHz mono 16-bit PCM
/// incrementally so the audio never has to live in RAM. It auto-checkpoints (`flush`) about
/// once per second of audio, which patches the WAV header lengths on disk: so even an
/// ABNORMAL exit (crash, force-quit, power loss — where the graceful `finish` never runs)
/// leaves a file readable up to the last checkpoint, losing at most ~1 s. An explicit
/// `finish` fully finalizes. (For short fixed-size clips use [`write_wav_12k`].)
pub struct WavSink {
    writer: hound::WavWriter<std::io::BufWriter<std::fs::File>>,
    /// Samples written since the last header checkpoint (flush at ~1 s of audio).
    since_flush: u32,
}

impl WavSink {
    /// Open a new 12 kHz mono WAV at `path` (parent dirs created).
    pub fn create(path: impl AsRef<Path>) -> std::io::Result<Self> {
        if let Some(dir) = path.as_ref().parent() {
            std::fs::create_dir_all(dir)?;
        }
        let spec = hound::WavSpec {
            channels: 1,
            sample_rate: VOICE_RATE,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        };
        let writer = hound::WavWriter::create(path, spec).map_err(to_io)?;
        Ok(Self {
            writer,
            since_flush: 0,
        })
    }

    /// Append a chunk of 12 kHz mono samples, checkpointing the header to disk about once
    /// per second so an abnormal exit still leaves a readable file.
    pub fn write(&mut self, samples: &[f32]) -> std::io::Result<()> {
        for &s in samples {
            let v = (s.clamp(-1.0, 1.0) * i16::MAX as f32) as i16;
            self.writer.write_sample(v).map_err(to_io)?;
        }
        self.since_flush += samples.len() as u32;
        if self.since_flush >= VOICE_RATE {
            self.checkpoint()?; // patches header + flushes the BufWriter
        }
        Ok(())
    }

    /// Bring the file up to date now: every sample written so far, and a header that says so.
    pub fn checkpoint(&mut self) -> std::io::Result<()> {
        self.since_flush = 0;
        self.writer.flush().map_err(to_io)
    }

    /// Finalize the WAV header (length) and close the file.
    pub fn finish(self) -> std::io::Result<()> {
        self.writer.finalize().map_err(to_io)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> std::path::PathBuf {
        std::env::temp_dir().join(format!("nexus_voice_{}_{}", std::process::id(), name))
    }

    /// ★ A message written in memory is the file the shack reads: the same samples back at 12 kHz.
    /// CONTROL: the bytes are a WAV's, and the file written to disk holds the same bytes.
    #[test]
    fn a_message_in_memory_reads_back_as_the_file_does() {
        let dir = scratch("mem");
        std::fs::create_dir_all(&dir).unwrap();
        let samples: Vec<f32> = (0..2400).map(|i| (i as f32 * 0.03).sin() * 0.4).collect();
        let bytes = wav_12k(&samples).unwrap();
        assert_eq!(&bytes[..4], b"RIFF");
        let p = dir.join("m.wav");
        std::fs::write(&p, &bytes).unwrap();
        let back = read_wav_12k(&p).unwrap();
        assert_eq!(back.len(), samples.len());
        for (a, b) in samples.iter().zip(&back) {
            assert!((a - b).abs() < 1e-3, "{a} vs {b}");
        }
        let q = dir.join("q.wav");
        write_wav_12k(&q, &samples).unwrap();
        assert_eq!(std::fs::read(&q).unwrap(), bytes);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn wav_round_trips_at_12k() {
        let dir = scratch("rt");
        let p = dir.join("m.wav");
        let samples: Vec<f32> = (0..1200).map(|i| (i as f32 * 0.05).sin() * 0.5).collect();
        write_wav_12k(&p, &samples).unwrap();
        let back = read_wav_12k(&p).unwrap();
        assert_eq!(back.len(), samples.len(), "same length at 12 kHz");
        for (a, b) in samples.iter().zip(&back) {
            assert!(
                (a - b).abs() < 1e-3,
                "within 16-bit quantization: {a} vs {b}"
            );
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn import_48k_stereo_downmixes_and_resamples() {
        // Simulate an imported 48 kHz stereo WAV; read_wav_12k must downmix + resample.
        let dir = scratch("imp");
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("s.wav");
        let spec = hound::WavSpec {
            channels: 2,
            sample_rate: 48_000,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        };
        let mut w = hound::WavWriter::create(&p, spec).unwrap();
        for i in 0..4800 {
            let v = ((i as f32 * 0.02).sin() * 0.4 * i16::MAX as f32) as i16;
            w.write_sample(v).unwrap(); // L
            w.write_sample(v).unwrap(); // R (same → mono == that signal)
        }
        w.finalize().unwrap();
        let out = read_wav_12k(&p).unwrap();
        // 4800 stereo frames @ 48k → 0.1 s → ~1200 samples @ 12 kHz.
        assert!(
            (out.len() as i64 - 1200).abs() <= 2,
            "resampled length ~1200: {}",
            out.len()
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A PCM WAV's bytes with whatever header the test wants, impossible ones included: the
    /// writer refuses some of them, a file from elsewhere does not.
    fn wav_bytes(channels: u16, rate: u32, bits: u16, data: &[u8]) -> Vec<u8> {
        let block = channels * bits / 8;
        let mut b = Vec::new();
        b.extend_from_slice(b"RIFF");
        b.extend_from_slice(&(36 + data.len() as u32).to_le_bytes());
        b.extend_from_slice(b"WAVEfmt ");
        b.extend_from_slice(&16u32.to_le_bytes());
        b.extend_from_slice(&1u16.to_le_bytes()); // PCM
        b.extend_from_slice(&channels.to_le_bytes());
        b.extend_from_slice(&rate.to_le_bytes());
        b.extend_from_slice(&(rate * u32::from(block)).to_le_bytes());
        b.extend_from_slice(&block.to_le_bytes());
        b.extend_from_slice(&bits.to_le_bytes());
        b.extend_from_slice(b"data");
        b.extend_from_slice(&(data.len() as u32).to_le_bytes());
        b.extend_from_slice(data);
        b
    }

    fn read_bytes(name: &str, bytes: &[u8]) -> std::io::Result<Vec<f32>> {
        let dir = scratch(name);
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("in.wav");
        std::fs::write(&p, bytes).unwrap();
        let out = read_wav_12k(&p);
        let _ = std::fs::remove_dir_all(&dir);
        out
    }

    /// A 1 KB file whose header says 1 sample a second is refused, quickly and without the
    /// 6,000,000-sample stretch it used to be resampled into (at 1 Hz a 2 MB file asked for 96 GB,
    /// and the failed allocation closed the program).
    #[test]
    fn a_wav_at_one_sample_a_second_is_refused() {
        let t = std::time::Instant::now();
        let err = read_bytes("1hz", &wav_bytes(1, 1, 16, &[0u8; 1000])).unwrap_err();
        assert_eq!(err.kind(), std::io::ErrorKind::InvalidData, "{err}");
        assert!(err.to_string().contains("sample rate"), "{err}");
        assert!(t.elapsed() < std::time::Duration::from_secs(1));
        // Just inside and outside the bounds the notification sounds use.
        let one = [0u8; 2];
        assert!(read_bytes("min", &wav_bytes(1, MIN_RATE, 16, &one)).is_ok());
        assert!(read_bytes("max", &wav_bytes(1, MAX_RATE, 16, &one)).is_ok());
        assert!(read_bytes("lo", &wav_bytes(1, MIN_RATE - 1, 16, &one)).is_err());
        assert!(read_bytes("hi", &wav_bytes(1, MAX_RATE + 1, 16, &one)).is_err());
    }

    /// A file longer than a voice message can be is refused; one exactly that long is read.
    #[test]
    fn a_wav_longer_than_the_longest_message_is_refused() {
        let longest = (MIN_RATE * MAX_VOICE_SECONDS) as usize;
        let err = read_bytes(
            "long",
            &wav_bytes(1, MIN_RATE, 8, &vec![128u8; longest + 1]),
        )
        .unwrap_err();
        assert_eq!(err.kind(), std::io::ErrorKind::InvalidData, "{err}");
        assert!(err.to_string().contains("minutes"), "{err}");
        let out = read_bytes("longest", &wav_bytes(1, MIN_RATE, 8, &vec![128u8; longest])).unwrap();
        assert_eq!(out.len(), VOICE_RATE as usize * MAX_VOICE_SECONDS as usize);
    }

    /// No channels, or more than a sound file may have, is refused; the most is read.
    #[test]
    fn a_wav_with_no_or_too_many_channels_is_refused() {
        assert!(read_bytes("ch0", &wav_bytes(0, 12_000, 16, &[0u8; 4])).is_err());
        let over = MAX_CHANNELS + 1;
        let err = read_bytes(
            "ch9",
            &wav_bytes(over, 12_000, 16, &vec![0u8; 2 * over as usize]),
        )
        .unwrap_err();
        assert_eq!(err.kind(), std::io::ErrorKind::InvalidData, "{err}");
        assert!(err.to_string().contains("channels"), "{err}");
        let most = MAX_CHANNELS as usize;
        assert!(read_bytes(
            "ch8",
            &wav_bytes(MAX_CHANNELS, 12_000, 16, &vec![0u8; 2 * most])
        )
        .is_ok());
    }

    /// An ordinary 48 kHz stereo and an 8 kHz mono import come out exactly as they did before the
    /// header was checked: the hash of every output sample's bits is pinned.
    #[test]
    fn ordinary_imports_are_unchanged() {
        fn fnv(xs: &[f32]) -> u64 {
            xs.iter().fold(0xcbf2_9ce4_8422_2325, |h, x| {
                (h ^ u64::from(x.to_bits())).wrapping_mul(0x0100_0000_01b3)
            })
        }
        let stereo: Vec<u8> = (0..4800)
            .flat_map(|i| {
                let l = ((i as f32 * 0.02).sin() * 12_000.0) as i16;
                let r = ((i as f32 * 0.035).cos() * 9_000.0) as i16;
                [l.to_le_bytes(), r.to_le_bytes()].concat()
            })
            .collect();
        let mono: Vec<u8> = (0..800)
            .flat_map(|i| (((i as f32 * 0.07).sin() * 20_000.0) as i16).to_le_bytes())
            .collect();
        let a = read_bytes("s48", &wav_bytes(2, 48_000, 16, &stereo)).unwrap();
        let b = read_bytes("m8", &wav_bytes(1, 8_000, 16, &mono)).unwrap();
        assert_eq!(
            [(a.len(), fnv(&a)), (b.len(), fnv(&b))],
            [(1200, 4465061131473064165), (1200, 17010799023124251068)]
        );
    }

    #[test]
    fn wav_sink_streams_chunks_to_a_valid_wav() {
        // The streaming sink (QSO recording) must produce a WAV that reads back identical to
        // the concatenation of the chunks written.
        let dir = scratch("sink");
        let p = dir.join("qso.wav");
        let chunks: Vec<Vec<f32>> = (0..5)
            .map(|c| {
                (0..240)
                    .map(|i| ((c * 240 + i) as f32 * 0.03).sin() * 0.4)
                    .collect()
            })
            .collect();
        let mut sink = WavSink::create(&p).unwrap();
        for ch in &chunks {
            sink.write(ch).unwrap();
        }
        sink.finish().unwrap();
        let flat: Vec<f32> = chunks.concat();
        let back = read_wav_12k(&p).unwrap();
        assert_eq!(back.len(), flat.len(), "all streamed chunks present");
        for (a, b) in flat.iter().zip(&back) {
            assert!(
                (a - b).abs() < 1e-3,
                "within 16-bit quantization: {a} vs {b}"
            );
        }
        let _ = std::fs::remove_dir_all(&dir);
    }
}
