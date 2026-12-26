//! The words of an alert, spoken by the operating system's own voice, as samples (#637).
//!
//! ⛔ NOTHING HERE OPENS A SOUND DEVICE. The system is asked to speak into memory or a file, and the
//! samples go to the window, which plays them where it plays its beeps (`ui/src/alerts.ts`): held
//! while the radio is on the air, cut at key-down, and held while this computer's default output is
//! or may be a TX audio device. A system voice left to play by itself follows none of that, and the
//! system's own speech settings can point it at any sound card, the radio's included.
//!
//! What speaks, all of it offline and already on the computer:
//! - Windows: the voices of Settings ▸ Time & language ▸ Speech (`Windows.Media.SpeechSynthesis`);
//! - macOS: `say`, writing a WAV file;
//! - Linux: `espeak-ng`, or the older `espeak`, writing a WAV file, where one is installed.
//!
//! No voice for the language asked is [`SoundRefusal::NoVoice`]: the window plays the standard tone
//! and says so. Words are never read by a voice of another language.
use tempo_codec::sound_file::SoundClip;

use crate::js8_sounds::{AlertClip, SoundRefusal};

/// The most characters spoken at once: an alert is a few words.
const MAX_WORDS: usize = 100;

/// `words` (in `lang`, one of the window's languages) as samples, for the window to play. Reads
/// nothing of the station's, so it runs the same on a computer driving one.
#[tauri::command]
pub async fn alert_speech_samples(words: String, lang: String) -> Result<AlertClip, SoundRefusal> {
    tauri::async_runtime::spawn_blocking(move || {
        let words = words.trim();
        // A leading dash would be read as an option by the programs that speak.
        if words.is_empty() || words.starts_with('-') || words.chars().count() > MAX_WORDS {
            return Err(SoundRefusal::Failed);
        }
        speak(words, &lang).map(AlertClip::from)
    })
    .await
    .map_err(|_| SoundRefusal::Failed)?
}

/// Whether a voice of language `tag` (`en-US`, `zh_TW`) speaks the window's language `lang`. The
/// two Chinese catalogs are told apart by region: Simplified for the mainland and Singapore,
/// Traditional for the rest.
#[cfg_attr(target_os = "linux", allow(dead_code))]
fn voice_speaks(tag: &str, lang: &str) -> bool {
    let tag = tag.to_ascii_lowercase().replace('_', "-");
    let (base, region) = tag.split_once('-').unwrap_or((&tag, ""));
    let traditional = ["tw", "hk", "mo", "hant"]
        .iter()
        .any(|r| region.split('-').any(|part| part == *r));
    match lang {
        "zh" => base == "zh" && !traditional,
        "zh-hant" => base == "zh" && traditional,
        _ => base == lang,
    }
}

/// A WAV file the system's speech program made, read as any sound file is, and removed.
#[cfg(not(windows))]
fn spoken_file(
    program: &str,
    args: &[&str],
    path: &std::path::Path,
    words: &str,
) -> Result<SoundClip, SoundRefusal> {
    let run = tempo_core::process::command(program)
        .args(args)
        .arg(path)
        .arg(words)
        .stdin(std::process::Stdio::null())
        .output();
    let clip = match run {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Err(SoundRefusal::NoVoice),
        Ok(out) if out.status.success() => {
            tempo_codec::sound_file::read_sound_file(path).map_err(|_| SoundRefusal::Failed)
        }
        _ => Err(SoundRefusal::Failed),
    };
    let _ = std::fs::remove_file(path);
    clip
}

/// A file name of this process's own for one utterance.
#[cfg(not(windows))]
fn scratch_wav() -> std::path::PathBuf {
    static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    std::env::temp_dir().join(format!("nexus-speech-{}-{n}.wav", std::process::id()))
}

#[cfg(windows)]
fn speak(words: &str, lang: &str) -> Result<SoundClip, SoundRefusal> {
    use windows::core::HSTRING;
    use windows::Media::SpeechSynthesis::SpeechSynthesizer;
    use windows::Storage::Streams::DataReader;

    let spoken = || -> windows::core::Result<Option<Vec<u8>>> {
        let speaks = |v: &windows::Media::SpeechSynthesis::VoiceInformation| {
            v.Language()
                .is_ok_and(|tag| voice_speaks(&tag.to_string(), lang))
        };
        // The operator's own default voice where it speaks this language, else the first that does.
        let voice = match SpeechSynthesizer::DefaultVoice() {
            Ok(v) if speaks(&v) => Some(v),
            _ => SpeechSynthesizer::AllVoices()?.into_iter().find(speaks),
        };
        let Some(voice) = voice else {
            return Ok(None);
        };
        let synth = SpeechSynthesizer::new()?;
        synth.SetVoice(&voice)?;
        let stream = synth
            .SynthesizeTextToStreamAsync(&HSTRING::from(words))?
            .get()?;
        let size = u32::try_from(stream.Size()?).unwrap_or(0);
        let reader = DataReader::CreateDataReader(&stream.GetInputStreamAt(0)?)?;
        reader.LoadAsync(size)?.get()?;
        let mut bytes = vec![0u8; size as usize];
        reader.ReadBytes(&mut bytes)?;
        Ok(Some(bytes))
    };
    match spoken() {
        Ok(Some(wav)) => {
            tempo_codec::sound_file::decode_sound(&wav).map_err(|_| SoundRefusal::Failed)
        }
        Ok(None) => Err(SoundRefusal::NoVoice),
        Err(e) => {
            eprintln!("nexus: the system voice did not speak: {e}");
            Err(SoundRefusal::Failed)
        }
    }
}

/// The name of the voice in `say -v ?`'s list that reads `lang`: the one macOS ships for the
/// language where it is there, else the first of that language. The list also holds novelty voices,
/// and in English they come first. Each line is a name (spaces allowed), a language tag, then `#`
/// and a sample sentence.
#[cfg(any(target_os = "macos", test))]
fn say_voice(list: &str, lang: &str) -> Option<String> {
    const SHIPPED: [&str; 9] = [
        "Samantha", "Anna", "Mónica", "Thomas", "Alice", "Kyoko", "Milena", "Tingting", "Meijia",
    ];
    let voices: Vec<&str> = list
        .lines()
        .filter_map(|line| {
            let (name, tag) = line.split('#').next()?.trim().rsplit_once(' ')?;
            voice_speaks(tag, lang).then_some(name.trim())
        })
        .collect();
    voices
        .iter()
        .find(|name| SHIPPED.contains(name))
        .or(voices.first())
        .map(|name| name.to_string())
}

#[cfg(target_os = "macos")]
fn speak(words: &str, lang: &str) -> Result<SoundClip, SoundRefusal> {
    let list = tempo_core::process::command("/usr/bin/say")
        .args(["-v", "?"])
        .output()
        .map_err(|_| SoundRefusal::NoVoice)?;
    let voice =
        say_voice(&String::from_utf8_lossy(&list.stdout), lang).ok_or(SoundRefusal::NoVoice)?;
    let args = [
        "-v",
        &voice,
        "--file-format=WAVE",
        "--data-format=LEI16@22050",
        "-o",
    ];
    spoken_file("/usr/bin/say", &args, &scratch_wav(), words)
}

#[cfg(not(any(windows, target_os = "macos")))]
fn speak(words: &str, lang: &str) -> Result<SoundClip, SoundRefusal> {
    speak_with(&["espeak-ng", "espeak"], words, lang)
}

/// `words` by the first of `programs` that is installed; each takes espeak's options.
#[cfg(not(any(windows, target_os = "macos")))]
fn speak_with(programs: &[&str], words: &str, lang: &str) -> Result<SoundClip, SoundRefusal> {
    // Mandarin is `cmn` to both of them, whichever way it is written.
    let voice = if lang.starts_with("zh") { "cmn" } else { lang };
    for program in programs {
        match spoken_file(program, &["-v", voice, "-w"], &scratch_wav(), words) {
            Err(SoundRefusal::NoVoice) => {}
            answer => return answer,
        }
    }
    Err(SoundRefusal::NoVoice)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_voice_reads_its_own_language_only() {
        assert!(voice_speaks("en-US", "en") && voice_speaks("en_GB", "en"));
        assert!(!voice_speaks("en-US", "de"));
        assert!(voice_speaks("zh-CN", "zh") && !voice_speaks("zh-CN", "zh-hant"));
        assert!(voice_speaks("zh_TW", "zh-hant") && !voice_speaks("zh_TW", "zh"));
        assert!(voice_speaks("zh-Hant-HK", "zh-hant") && !voice_speaks("zh-Hant-HK", "zh"));
    }

    #[test]
    fn a_mac_reads_with_the_voice_it_ships_not_a_novelty_one() {
        let list = "Albert              en_US    # Hello! My name is Albert.\n\
                    Bad News            en_US    # Hello! My name is Bad News.\n\
                    Samantha            en_US    # Hello! My name is Samantha.\n\
                    Eddy (German (Germany)) de_DE    # Hallo! Ich heiße Eddy.\n";
        assert_eq!(say_voice(list, "en").as_deref(), Some("Samantha"));
        assert_eq!(
            say_voice(list, "de").as_deref(),
            Some("Eddy (German (Germany))"),
            "no shipped one: the first of the language"
        );
        assert_eq!(say_voice(list, "ja"), None);
    }

    /// The words and the language reach the program, what it wrote is read back, and the file is
    /// gone after. With none installed the answer is "no voice", and with one that fails, "failed".
    #[cfg(target_os = "linux")]
    #[test]
    fn the_speech_programs_file_is_read_and_removed() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("nexus-speech-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let script = |name: &str, body: &str| {
            let p = dir.join(name);
            std::fs::write(&p, format!("#!/bin/sh\n{body}\n")).unwrap();
            std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
            p.to_string_lossy().into_owned()
        };
        let wav = dir.join("spoken.wav");
        std::fs::write(&wav, crate::js8_sounds::tests::tiny_wav()).unwrap();
        let said = dir.join("said.txt");
        let good = script(
            "good",
            &format!(
                "echo \"$@\" > {}\ncp {} \"$4\"",
                said.display(),
                wav.display()
            ),
        );
        let bad = script("bad", "exit 1");

        let clip = speak_with(&["/nowhere/espeak-ng", &good], "Calling you", "zh-hant").unwrap();
        assert_eq!((clip.rate, clip.samples.len()), (12_000, 2));
        let said = std::fs::read_to_string(&said).unwrap();
        let args: Vec<&str> = said.trim().splitn(5, ' ').collect();
        assert_eq!(
            (args[..3].to_vec(), args[4]),
            (vec!["-v", "cmn", "-w"], "Calling you")
        );
        assert!(!std::path::Path::new(args[3]).exists(), "left {}", args[3]);

        assert_eq!(
            speak_with(&["/nowhere/a", "/nowhere/b"], "Logged", "en"),
            Err(SoundRefusal::NoVoice)
        );
        assert_eq!(
            speak_with(&[&bad], "Logged", "en"),
            Err(SoundRefusal::Failed)
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// On Windows, for real: the system's own voice, into memory.
    #[cfg(windows)]
    #[test]
    fn windows_speaks_into_memory() {
        let tag = windows::Media::SpeechSynthesis::SpeechSynthesizer::DefaultVoice()
            .unwrap()
            .Language()
            .unwrap()
            .to_string();
        let lang = tag.split('-').next().unwrap();
        let clip = speak("Nexus", lang).unwrap();
        assert!(clip.samples.iter().any(|s| s.abs() > 0.05), "silence");
        assert_eq!(speak("Nexus", "xx"), Err(SoundRefusal::NoVoice));
    }
}
