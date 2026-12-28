//! The words of an alert, spoken by the operating system's own voice, as samples (#637).
//!
//! ⛔ NOTHING HERE OPENS A SOUND DEVICE. The system is asked to speak into memory or a file, and the
//! samples go to the window, which plays them where it plays its beeps (`ui/src/alerts.ts`): held
//! while Nexus sees the radio on the air, cut when it sees a key, and held while this computer's
//! default output is or may be a TX audio device. A system voice left to play by itself follows none of that, and the
//! system's own speech settings can point it at any sound card, the radio's included.
//!
//! What speaks, all of it offline and already on the computer:
//! - Windows: the voices of Settings ▸ Time & language ▸ Speech (`Windows.Media.SpeechSynthesis`);
//! - macOS: `say`, writing a WAV file;
//! - Linux: `espeak-ng`, or the older `espeak`, writing a WAV file, where one is installed.
//!
//! No voice for the language asked is [`SoundRefusal::NoVoice`]: the window plays the standard tone
//! and says so. Words are never read by a voice of another language.
use std::time::{Duration, Instant};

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

/// How long the system's voice may take over a few words before it is given up: it needs a fraction
/// of a second, and a voice that hangs must not leave a process and a thread behind for good.
const SPEECH_LIMIT: Duration = Duration::from_secs(10);

/// Runs `program` to its end, for at most `limit`; one that takes longer is ended. Whether it
/// succeeded, and what it printed.
#[cfg(not(windows))]
fn answer_within(
    limit: Duration,
    mut program: std::process::Command,
) -> std::io::Result<(bool, Vec<u8>)> {
    use std::process::Stdio;
    let mut child = program
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    // Read as it is printed: a full pipe would hold the program up.
    let (done, printed) = std::sync::mpsc::channel();
    if let Some(mut out) = child.stdout.take() {
        std::thread::spawn(move || {
            let mut bytes = Vec::new();
            let _ = std::io::Read::read_to_end(&mut out, &mut bytes);
            let _ = done.send(bytes);
        });
    }
    let deadline = Instant::now() + limit;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let printed = printed.recv_timeout(Duration::from_secs(1));
                return Ok((status.success(), printed.unwrap_or_default()));
            }
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(10)),
            ended => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(ended
                    .err()
                    .unwrap_or_else(|| std::io::ErrorKind::TimedOut.into()));
            }
        }
    }
}

/// A folder in the shared temp folder that is new, has a name nobody can guess, and that only this
/// user can open; removed with what is in it.
#[cfg(not(windows))]
struct PrivateDir(std::path::PathBuf);

#[cfg(not(windows))]
impl PrivateDir {
    fn new() -> Option<Self> {
        use std::os::unix::fs::DirBuilderExt;
        let name = crate::cluster_share::random_hex()?;
        let dir = std::env::temp_dir().join(format!("nexus-speech-{name}"));
        // Refused when anything of that name is there already, a link included.
        std::fs::DirBuilder::new().mode(0o700).create(&dir).ok()?;
        Some(Self(dir))
    }
}

#[cfg(not(windows))]
impl Drop for PrivateDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// `words` by the system's speech program, into a WAV file read as any sound file is, and removed.
#[cfg(not(windows))]
fn spoken_file(
    program: &str,
    args: &[&str],
    words: &str,
    limit: Duration,
) -> Result<SoundClip, SoundRefusal> {
    let dir = PrivateDir::new().ok_or(SoundRefusal::Failed)?;
    let path = dir.0.join("words.wav");
    let mut run = tempo_core::process::command(program);
    run.args(args).arg(&path).arg(words);
    match answer_within(limit, run) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Err(SoundRefusal::NoVoice),
        Ok((true, _)) => {
            tempo_codec::sound_file::read_sound_file(&path).map_err(|_| SoundRefusal::Failed)
        }
        _ => Err(SoundRefusal::Failed),
    }
}

/// Waits until a Windows operation is no longer under way (`AsyncStatus::Started`, 0), for at most
/// [`SPEECH_LIMIT`] from `since`; one that takes longer is cancelled.
#[cfg(windows)]
fn finished(
    since: Instant,
    status: impl Fn() -> windows::core::Result<i32>,
    cancel: impl Fn() -> windows::core::Result<()>,
) -> windows::core::Result<()> {
    /// `HRESULT_FROM_WIN32(ERROR_TIMEOUT)`.
    const TIMED_OUT: windows::core::HRESULT = windows::core::HRESULT(0x8007_05B4_u32 as i32);
    while status()? == 0 {
        if since.elapsed() >= SPEECH_LIMIT {
            let _ = cancel();
            return Err(TIMED_OUT.into());
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    Ok(())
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
        let since = Instant::now();
        let speaking = synth.SynthesizeTextToStreamAsync(&HSTRING::from(words))?;
        finished(since, || Ok(speaking.Status()?.0), || speaking.Cancel())?;
        let stream = speaking.GetResults()?;
        let size = u32::try_from(stream.Size()?).unwrap_or(0);
        let reader = DataReader::CreateDataReader(&stream.GetInputStreamAt(0)?)?;
        let loading = reader.LoadAsync(size)?;
        finished(since, || Ok(loading.Status()?.0), || loading.Cancel())?;
        loading.GetResults()?;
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
    let mut ask = tempo_core::process::command("/usr/bin/say");
    ask.args(["-v", "?"]);
    let (_, list) = answer_within(SPEECH_LIMIT, ask).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => SoundRefusal::NoVoice,
        _ => SoundRefusal::Failed,
    })?;
    let voice = say_voice(&String::from_utf8_lossy(&list), lang).ok_or(SoundRefusal::NoVoice)?;
    let args = [
        "-v",
        &voice,
        "--file-format=WAVE",
        "--data-format=LEI16@22050",
        "-o",
    ];
    spoken_file("/usr/bin/say", &args, words, SPEECH_LIMIT)
}

#[cfg(not(any(windows, target_os = "macos")))]
fn speak(words: &str, lang: &str) -> Result<SoundClip, SoundRefusal> {
    speak_with(&["espeak-ng", "espeak"], words, lang, SPEECH_LIMIT)
}

/// `words` by the first of `programs` that is installed; each takes espeak's options.
#[cfg(not(any(windows, target_os = "macos")))]
fn speak_with(
    programs: &[&str],
    words: &str,
    lang: &str,
    limit: Duration,
) -> Result<SoundClip, SoundRefusal> {
    // Mandarin is `cmn` to both of them, whichever way it is written.
    let voice = if lang.starts_with("zh") { "cmn" } else { lang };
    for program in programs {
        match spoken_file(program, &["-v", voice, "-w"], words, limit) {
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

        let clip = speak_with(
            &["/nowhere/espeak-ng", &good],
            "Calling you",
            "zh-hant",
            SPEECH_LIMIT,
        )
        .unwrap();
        assert_eq!((clip.rate, clip.samples.len()), (12_000, 2));
        let said = std::fs::read_to_string(&said).unwrap();
        let args: Vec<&str> = said.trim().splitn(5, ' ').collect();
        assert_eq!(
            (args[..3].to_vec(), args[4]),
            (vec!["-v", "cmn", "-w"], "Calling you")
        );
        assert!(!std::path::Path::new(args[3]).exists(), "left {}", args[3]);

        assert_eq!(
            speak_with(&["/nowhere/a", "/nowhere/b"], "Logged", "en", SPEECH_LIMIT),
            Err(SoundRefusal::NoVoice)
        );
        assert_eq!(
            speak_with(&[&bad], "Logged", "en", SPEECH_LIMIT),
            Err(SoundRefusal::Failed)
        );

        // The file lies in a folder that was not there before, that only this user can open, and
        // whose name is another one every time.
        let seen = dir.join("seen.txt");
        let look = script(
            "look",
            &format!(
                "d=$(dirname \"$4\"); echo \"$d $(stat -c %a \"$d\") $(ls -A \"$d\" | wc -l)\" >> {}; exit 1",
                seen.display()
            ),
        );
        for _ in 0..2 {
            let _ = speak_with(&[&look], "Logged", "en", SPEECH_LIMIT);
        }
        let seen = std::fs::read_to_string(&seen).unwrap();
        let folders: Vec<Vec<&str>> = seen.lines().map(|l| l.split(' ').collect()).collect();
        assert_eq!(folders.len(), 2);
        assert_ne!(folders[0][0], folders[1][0]);
        for folder in &folders {
            let name = folder[0].rsplit_once("nexus-speech-").unwrap().1;
            assert_eq!((name.len(), &folder[1..]), (64, &["700", "0"][..]));
            assert!(!std::path::Path::new(folder[0]).exists(), "left behind");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A program that never ends is ended itself at the limit, and one that prints more than a pipe
    /// holds is read to its end.
    #[cfg(target_os = "linux")]
    #[test]
    fn a_speech_program_that_hangs_is_ended() {
        let run = |line: &str| {
            let mut sh = tempo_core::process::command("/bin/sh");
            sh.args(["-c", line]);
            sh
        };
        let pid = std::env::temp_dir().join(format!("nexus-speech-pid-{}", std::process::id()));
        let started = Instant::now();
        let hung = answer_within(
            Duration::from_millis(500),
            run(&format!("echo $$ > {}; exec sleep 60", pid.display())),
        );
        assert_eq!(hung.unwrap_err().kind(), std::io::ErrorKind::TimedOut);
        assert!(started.elapsed() < Duration::from_secs(20));
        let n = std::fs::read_to_string(&pid).unwrap();
        let _ = std::fs::remove_file(&pid);
        assert!(
            !std::path::Path::new("/proc").join(n.trim()).exists(),
            "still running"
        );

        let (ok, printed) = answer_within(SPEECH_LIMIT, run("head -c 300000 /dev/zero")).unwrap();
        assert_eq!((ok, printed.len()), (true, 300_000));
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
