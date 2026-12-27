//! Settings ▸ JS8 ▸ Sounds: JS8's notification sounds, each its built-in tone or a WAV
//! file the operator picked (as JS8Call lets each of its notifications play one: the seven rows,
//! Configuration.cpp:1996-2002; the "Select" button's "Wave Files (*.wav)" dialog, :2054-2066), on
//! the output the operator picked (JS8Call's notification audio device, UI_Constructor.cpp:228-233).
//!
//! Two commands, each run on the computer the operator sits at:
//! - `pick_js8_sound_file`: the OS file picker. It reads a path back and remembers it for this run
//!   so Test can play it before Save; the Settings form holds it and Save writes it.
//! - `play_js8_sound`: plays one event's sound HERE, in Rust. The window never gets a file's bytes.
//!
//! On a computer driving a station, client mode answers `play_js8_sound` itself: the event's
//! built-in tone in that computer's headset ([`tone_at`]), never a file. The station's files never
//! leave the station (a settings read from afar carries none).
//!
//! WHAT IS READ. Only a file the operator chose: the one Settings holds for that event, or one the
//! picker returned in this run. Any other path the window names is refused unread
//! ([`SoundRefusal::NotPicked`]). What is read is bounded and checked by `tempo_codec::sound_file`
//! (a regular file, at most 10 MiB, RIFF/WAVE, a plausible format); a file that fails plays the
//! built-in tone instead, and the window is told why so it can say so once.
//!
//! WHERE IT PLAYS. `js8_sound_device` (empty: the system default output), and never a device the
//! station transmits from: `tempo_audio::notify_sound` checks the device that opens against every
//! configured TX audio device at each play, with the settings as they are then. A refused device
//! plays NOTHING, not even the tone: falling back to another output could land on the very device
//! the check refused.
//!
//! Nothing here writes, and nothing here transmits.
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::path::Path;
use std::sync::Mutex;
use tauri::{AppHandle, State};
use tempo_app::settings::Settings;
use tempo_codec::sound_file::{read_sound_file, SoundClip, SoundFileRefusal};

use crate::SharedEngine;

/// JS8Call's seven notification events, by the names Settings `js8Sounds` holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Js8SoundEvent {
    Cq,
    Hb,
    Ack,
    Directed,
    Inbox,
    CallNew,
    CallOld,
}

impl Js8SoundEvent {
    fn key(self) -> &'static str {
        match self {
            Self::Cq => "cq",
            Self::Hb => "hb",
            Self::Ack => "ack",
            Self::Directed => "directed",
            Self::Inbox => "inbox",
            Self::CallNew => "callNew",
            Self::CallOld => "callOld",
        }
    }

    /// The built-in tone (Hz, and whether it rings twice): each apart from the window's other
    /// alerts, and a message for me rings twice.
    fn tone(self) -> (f32, bool) {
        match self {
            Self::Cq => (587.0, false),
            Self::Hb => (466.0, false),
            Self::Ack => (1046.0, false),
            Self::Directed => (932.0, true),
            Self::Inbox => (784.0, true),
            Self::CallNew => (698.0, false),
            Self::CallOld => (554.0, false),
        }
    }
}

/// Why a sound, or its file, did not play. The window names each in the operator's language.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SoundRefusal {
    // A file that did not play; the tone played instead.
    Missing,
    NotAFile,
    Unreadable,
    TooLarge,
    NotWav,
    BadFormat,
    /// On another computer (a Windows network share, or a link to one): never opened, since
    /// opening it can send the Windows sign-in to that server.
    Network,
    /// A path the operator did not choose (not in Settings for that event, not picked this run).
    NotPicked,
    // Nothing played.
    /// The output is a device the station transmits from (VOX safety).
    TxDevice,
    /// The output is the system default, and a TX audio device (the station's or a radio
    /// profile's) is set to the system default too (VOX safety).
    TxDefault,
    /// The output cannot be proven different from a TX audio device by name (Linux: anything but
    /// two different sound cards, such as the sound server's default or an `~/.asoundrc` device),
    /// so it is refused (VOX safety).
    TxUnsure,
    /// No such output here.
    NoDevice,
    /// The output would not open or play.
    Failed,
    /// This computer has no voice for the language asked (`speech`).
    NoVoice,
}

impl From<SoundFileRefusal> for SoundRefusal {
    fn from(r: SoundFileRefusal) -> Self {
        match r {
            SoundFileRefusal::Missing => Self::Missing,
            SoundFileRefusal::NotAFile => Self::NotAFile,
            SoundFileRefusal::Unreadable => Self::Unreadable,
            SoundFileRefusal::TooLarge => Self::TooLarge,
            SoundFileRefusal::NotWav => Self::NotWav,
            SoundFileRefusal::BadFormat => Self::BadFormat,
            SoundFileRefusal::Network => Self::Network,
        }
    }
}

/// What played: the tone in place of the file, and why, when a file was asked for and did not.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SoundPlayed {
    pub file_refused: Option<SoundRefusal>,
}

/// The paths the picker returned this run: Test plays one before Save writes it.
static PICKED: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());

/// Whether `path` is one the operator chose for `event`: the file Settings holds for it, or one
/// the picker returned this run.
fn chosen(
    settings: &Settings,
    event: Js8SoundEvent,
    path: &str,
    picked: &BTreeSet<String>,
) -> bool {
    settings
        .js8_sound_files
        .get(event.key())
        .map(|saved| saved.trim())
        == Some(path)
        || picked.contains(path)
}

/// The sound to play for `event`: the chosen file's samples, else the tone with why the file did
/// not play. Reads nothing unless the path is one the operator chose.
fn clip_for(
    settings: &Settings,
    event: Js8SoundEvent,
    file: Option<&str>,
    picked: &BTreeSet<String>,
) -> (SoundClip, Option<SoundRefusal>) {
    let tone = || {
        let (hz, double) = event.tone();
        SoundClip {
            rate: tempo_audio_rate(),
            samples: tone_samples(hz, double),
        }
    };
    let Some(path) = file.map(str::trim).filter(|p| !p.is_empty()) else {
        return (tone(), None);
    };
    if !chosen(settings, event, path, picked) {
        return (tone(), Some(SoundRefusal::NotPicked));
    }
    match read_sound_file(Path::new(path)) {
        Ok(clip) => (clip, None),
        Err(why) => (tone(), Some(why.into())),
    }
}

#[cfg(feature = "radio")]
fn tempo_audio_rate() -> u32 {
    tempo_audio::notify_sound::TONE_RATE
}
#[cfg(feature = "radio")]
fn tone_samples(hz: f32, double: bool) -> Vec<f32> {
    tempo_audio::notify_sound::tone(hz, double)
}
#[cfg(not(feature = "radio"))]
fn tempo_audio_rate() -> u32 {
    48_000
}
#[cfg(not(feature = "radio"))]
fn tone_samples(_hz: f32, _double: bool) -> Vec<f32> {
    Vec::new()
}

/// `event`'s built-in tone at `rate`: what a computer driving the station plays for a JS8 sound,
/// into its own headset (`client_mode`). Never a file. Empty in a build without the radio.
pub(crate) fn tone_at(event: Js8SoundEvent, rate: u32) -> Vec<f32> {
    let (hz, double) = event.tone();
    tone_samples_at(hz, double, rate)
}
#[cfg(feature = "radio")]
fn tone_samples_at(hz: f32, double: bool, rate: u32) -> Vec<f32> {
    tempo_audio::notify_sound::tone_at(hz, double, rate)
}
#[cfg(not(feature = "radio"))]
fn tone_samples_at(_hz: f32, _double: bool, _rate: u32) -> Vec<f32> {
    Vec::new()
}

/// The OS file picker for one sound's WAV file. `None` when it is cancelled: never an error, and
/// never a change. The callback form, for the reason `pick_data_folder` gives.
#[tauri::command]
pub async fn pick_js8_sound_file(app: AppHandle) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .add_filter("WAV", &["wav", "WAV"])
        .pick_file(move |picked| {
            let _ = tx.send(picked);
        });
    let path = rx
        .await
        .ok()
        .flatten()
        .and_then(|p| p.into_path().ok())
        .map(|p| p.to_string_lossy().into_owned())?;
    PICKED
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(path.clone());
    Some(path)
}

/// Play `event`'s sound here: `file` (the form's, so Test plays an unsaved pick) or its tone, on
/// Settings' `js8SoundDevice`, unless that is a TX device. Settings' Test hands the form's output
/// (`device`) and the form's TX audio devices (`tx_devices`), so it plays where the form says before
/// Save; that output is refused against the saved TX devices AND the form's. `Ok` says whether a
/// file fell back to the tone; `Err` is that nothing played.
#[tauri::command]
pub async fn play_js8_sound(
    state: State<'_, SharedEngine>,
    event: Js8SoundEvent,
    file: Option<String>,
    device: Option<String>,
    tx_devices: Option<Vec<String>>,
) -> Result<SoundPlayed, SoundRefusal> {
    let settings = crate::with_engine(&state, |eng| eng.settings().clone())
        .await
        .map_err(|_| SoundRefusal::Failed)?;
    tauri::async_runtime::spawn_blocking(move || {
        let picked = PICKED.lock().unwrap_or_else(|e| e.into_inner()).clone();
        let (clip, file_refused) = clip_for(&settings, event, file.as_deref(), &picked);
        play_on(&settings, device, tx_devices, clip)?;
        Ok(SoundPlayed { file_refused })
    })
    .await
    .map_err(|_| SoundRefusal::Failed)?
}

/// Where a sound goes and what it must never reach, from the settings as they are at this play: the
/// operator's output (`js8SoundDevice`, or the form's from Settings' Test), and every TX audio
/// device the station has configured, with the form's added from Test: never fewer than saved.
#[cfg(feature = "radio")]
fn sound_route(
    settings: &Settings,
    form_device: Option<String>,
    form_tx: Option<Vec<String>>,
) -> (String, Vec<String>) {
    let mut tx = tempo_audio::notify_sound::tx_audio_devices(settings);
    tx.extend(form_tx.unwrap_or_default());
    (
        form_device.unwrap_or_else(|| settings.js8_sound_device.clone()),
        tx,
    )
}

/// Play `clip` on the operator's output, refused on a TX device (`tempo_audio::notify_sound`).
#[cfg(feature = "radio")]
fn play_on(
    settings: &Settings,
    form_device: Option<String>,
    form_tx: Option<Vec<String>>,
    clip: SoundClip,
) -> Result<(), SoundRefusal> {
    use tempo_audio::notify_sound::play;
    let (device, tx_devices) = sound_route(settings, form_device, form_tx);
    play(&device, tx_devices, clip.rate, clip.samples).map_err(|e| refusal_of(e, "a JS8 sound"))
}

/// A refusal of `tempo_audio::notify_sound` in the window's words; a failure is logged, as `what`.
#[cfg(feature = "radio")]
fn refusal_of(e: tempo_audio::notify_sound::PlayRefusal, what: &str) -> SoundRefusal {
    use tempo_audio::notify_sound::PlayRefusal;
    match e {
        PlayRefusal::TxDevice => SoundRefusal::TxDevice,
        PlayRefusal::TxDefault => SoundRefusal::TxDefault,
        PlayRefusal::TxUnsure => SoundRefusal::TxUnsure,
        PlayRefusal::NoDevice => SoundRefusal::NoDevice,
        PlayRefusal::Failed(why) => {
            eprintln!("nexus: {what} did not play: {why}");
            SoundRefusal::Failed
        }
    }
}

/// A sound for the window to play with its beeps (`ui/src/alerts.ts`), which holds it off the air
/// and off a TX audio device as it holds them: mono samples at `rate`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AlertClip {
    rate: u32,
    samples: Vec<i16>,
}

impl From<SoundClip> for AlertClip {
    /// More than 48,000 samples a second are averaged down: they are not heard, and all of them
    /// cross to the window.
    fn from(clip: SoundClip) -> Self {
        let every = clip.rate.div_ceil(48_000).max(1);
        Self {
            rate: clip.rate / every,
            samples: clip
                .samples
                .chunks(every as usize)
                .map(|c| (c.iter().sum::<f32>() / c.len() as f32 * f32::from(i16::MAX)) as i16)
                .collect(),
        }
    }
}

/// The samples of the operator's own WAV file for an alert sound (#637), read and checked as JS8's
/// files are. Only a file the operator chose: one Settings holds for an alert sound, or one the
/// picker returned this run. Plays nothing.
#[tauri::command]
pub async fn alert_sound_samples(
    state: State<'_, SharedEngine>,
    file: String,
) -> Result<AlertClip, SoundRefusal> {
    let settings = crate::with_engine(&state, |eng| eng.settings().clone())
        .await
        .map_err(|_| SoundRefusal::Failed)?;
    tauri::async_runtime::spawn_blocking(move || {
        let picked = PICKED.lock().unwrap_or_else(|e| e.into_inner()).clone();
        alert_clip(&settings, &file, &picked)
    })
    .await
    .map_err(|_| SoundRefusal::Failed)?
}

fn alert_clip(
    settings: &Settings,
    file: &str,
    picked: &BTreeSet<String>,
) -> Result<AlertClip, SoundRefusal> {
    let path = file.trim();
    if !settings.sound_files.values().any(|f| f.trim() == path) && !picked.contains(path) {
        return Err(SoundRefusal::NotPicked);
    }
    Ok(read_sound_file(Path::new(path))?.into())
}

/// Whether the window's own beeps may play now: `None`, or why not. They are WebAudio sounds
/// (`ui/src/alerts.ts`), which play on this computer's system default output, so that output is
/// held to the JS8 sounds' guard: against every TX audio device as the settings are now, and the TX
/// output the radio holds open (`tempo_audio::notify_sound::refuse_default_output`). The window asks
/// every few seconds, and five times a second while a file or a voice sounds, and plays nothing
/// while this gives a reason. Opens nothing, writes nothing.
#[tauri::command]
pub async fn ui_sounds_refused(
    state: State<'_, SharedEngine>,
) -> Result<Option<SoundRefusal>, SoundRefusal> {
    let settings = crate::with_engine(&state, |eng| eng.settings().clone())
        .await
        .map_err(|_| SoundRefusal::Failed)?;
    tauri::async_runtime::spawn_blocking(move || default_output_refusal(&settings))
        .await
        .map_err(|_| SoundRefusal::Failed)
}

#[cfg(feature = "radio")]
fn default_output_refusal(settings: &Settings) -> Option<SoundRefusal> {
    let tx_devices = tempo_audio::notify_sound::tx_audio_devices(settings);
    tempo_audio::notify_sound::refuse_default_output(&tx_devices)
        .err()
        .map(|e| refusal_of(e, "the output check for the window's beeps"))
}

/// A build without the radio has no TX audio device to keep the beeps from.
#[cfg(not(feature = "radio"))]
fn default_output_refusal(_settings: &Settings) -> Option<SoundRefusal> {
    None
}

/// A build without the radio has no sound devices.
#[cfg(not(feature = "radio"))]
fn play_on(
    _settings: &Settings,
    _form_device: Option<String>,
    _form_tx: Option<Vec<String>>,
    _clip: SoundClip,
) -> Result<(), SoundRefusal> {
    Err(SoundRefusal::NoDevice)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::path::PathBuf;

    fn scratch(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "nexus-js8-sounds-{tag}-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// A 44-byte PCM WAV header and two samples.
    pub(crate) fn tiny_wav() -> Vec<u8> {
        let mut b = Vec::new();
        b.extend_from_slice(b"RIFF");
        b.extend_from_slice(&40u32.to_le_bytes());
        b.extend_from_slice(b"WAVEfmt ");
        b.extend_from_slice(&16u32.to_le_bytes());
        b.extend_from_slice(&1u16.to_le_bytes()); // PCM
        b.extend_from_slice(&1u16.to_le_bytes()); // mono
        b.extend_from_slice(&12_000u32.to_le_bytes());
        b.extend_from_slice(&24_000u32.to_le_bytes());
        b.extend_from_slice(&2u16.to_le_bytes());
        b.extend_from_slice(&16u16.to_le_bytes());
        b.extend_from_slice(b"data");
        b.extend_from_slice(&4u32.to_le_bytes());
        b.extend_from_slice(&[0, 0, 0, 0x40]);
        b
    }

    /// THE WINDOW CANNOT READ WHAT THE OPERATOR DID NOT CHOOSE: a path that is neither the event's
    /// saved file nor one picked this run is refused unread, a real WAV included.
    #[test]
    fn only_a_file_the_operator_chose_is_read() {
        let dir = scratch("chosen");
        let cq = dir.join("cq.wav");
        std::fs::write(&cq, tiny_wav()).unwrap();
        let cq = cq.to_string_lossy().into_owned();
        let mut settings = Settings::default();
        let none = BTreeSet::new();

        let (_, why) = clip_for(&settings, Js8SoundEvent::Cq, Some(&cq), &none);
        assert_eq!(why, Some(SoundRefusal::NotPicked), "never chosen");

        settings.js8_sound_files.insert("cq".into(), cq.clone());
        let (clip, why) = clip_for(&settings, Js8SoundEvent::Cq, Some(&cq), &none);
        assert_eq!((clip.rate, why), (12_000, None), "the event's saved file");
        let (_, why) = clip_for(&settings, Js8SoundEvent::Hb, Some(&cq), &none);
        assert_eq!(
            why,
            Some(SoundRefusal::NotPicked),
            "another event's file is not this one's"
        );

        let picked: BTreeSet<String> = [cq.clone()].into();
        let (clip, why) = clip_for(&Settings::default(), Js8SoundEvent::Ack, Some(&cq), &picked);
        assert_eq!(
            (clip.rate, why),
            (12_000, None),
            "picked this run, before Save"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// An alert's file (#637) is read only when the operator chose it, for any alert sound, and
    /// one that cannot play says why, a network share unopened.
    #[test]
    fn an_alerts_file_is_read_only_when_chosen_and_says_why_it_cannot_play() {
        let dir = scratch("alert");
        let own = dir.join("call.wav");
        std::fs::write(&own, tiny_wav()).unwrap();
        let own = own.to_string_lossy().into_owned();
        let text = dir.join("notes.wav");
        std::fs::write(&text, b"just some words").unwrap();
        let text = text.to_string_lossy().into_owned();
        let gone = dir.join("gone.wav").to_string_lossy().into_owned();
        let huge = dir.join("huge.wav");
        std::fs::File::create(&huge)
            .unwrap()
            .set_len(tempo_codec::sound_file::MAX_SOUND_FILE_BYTES + 1)
            .unwrap();
        let huge = huge.to_string_lossy().into_owned();
        let share = r"\\server\share\call.wav".to_string();
        let mut settings = Settings::default();
        let none = BTreeSet::new();
        assert_eq!(
            alert_clip(&settings, &own, &none),
            Err(SoundRefusal::NotPicked),
            "never chosen"
        );
        let clip = Ok(AlertClip {
            rate: 12_000,
            samples: vec![0, 16_383],
        });
        assert_eq!(
            alert_clip(&settings, &own, &[own.clone()].into()),
            clip,
            "picked this run, before Save"
        );
        settings
            .sound_files
            .insert("myCall".into(), format!(" {own}"));
        assert_eq!(alert_clip(&settings, &own, &none), clip, "saved");
        for (path, why) in [
            (&text, SoundRefusal::NotWav),
            (&gone, SoundRefusal::Missing),
            (&huge, SoundRefusal::TooLarge),
            (&share, SoundRefusal::Network),
        ] {
            settings.sound_files.insert("cq".into(), path.clone());
            assert_eq!(alert_clip(&settings, path, &none), Err(why), "{path}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_clip_of_a_high_rate_is_averaged_down_for_the_window() {
        let clip = AlertClip::from(SoundClip {
            rate: 96_000,
            samples: vec![1.0, 0.0, -1.0, -1.0, 0.5],
        });
        assert_eq!(clip.rate, 48_000);
        assert_eq!(clip.samples, [16_383, -32_767, 16_383]);
    }

    /// The window's path is trimmed before it is matched, so the saved one is too: a saved path
    /// with spaces around it is the operator's choice, not a path nobody chose.
    #[test]
    fn a_saved_path_with_spaces_around_it_is_still_the_one_chosen() {
        let dir = scratch("trimmed");
        let cq = dir.join("cq.wav");
        std::fs::write(&cq, tiny_wav()).unwrap();
        let cq = cq.to_string_lossy().into_owned();
        let mut settings = Settings::default();
        settings
            .js8_sound_files
            .insert("cq".into(), format!(" {cq}\t"));
        let (clip, why) = clip_for(&settings, Js8SoundEvent::Cq, Some(&cq), &BTreeSet::new());
        assert_eq!((clip.rate, why), (12_000, None));
        let (_, why) = clip_for(&settings, Js8SoundEvent::Hb, Some(&cq), &BTreeSet::new());
        assert_eq!(why, Some(SoundRefusal::NotPicked), "control: another event");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_chosen_file_that_cannot_play_gives_the_tone_and_says_why() {
        let dir = scratch("fallback");
        let gone = dir.join("gone.wav").to_string_lossy().into_owned();
        let text = dir.join("notes.wav");
        std::fs::write(&text, b"just some words").unwrap();
        let text = text.to_string_lossy().into_owned();
        let folder = dir.to_string_lossy().into_owned();
        let picked: BTreeSet<String> = [gone.clone(), text.clone(), folder.clone()].into();
        let s = Settings::default();
        for (path, why) in [
            (&gone, SoundRefusal::Missing),
            (&text, SoundRefusal::NotWav),
            (&folder, SoundRefusal::NotAFile),
        ] {
            let (clip, got) = clip_for(&s, Js8SoundEvent::Inbox, Some(path), &picked);
            assert_eq!(got, Some(why), "{path}");
            assert_eq!(clip.rate, tempo_audio_rate(), "the tone instead");
        }
        let (_, got) = clip_for(&s, Js8SoundEvent::Inbox, None, &picked);
        assert_eq!(got, None, "no file: the tone, nothing to say");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A sound file on a network share is never opened, even when it is the operator's own saved
    /// choice: the tone plays, and the window is told why.
    #[test]
    fn a_chosen_file_on_a_network_share_plays_the_tone_unopened() {
        let share = r"\\server\share\cq.wav".to_string();
        let mut settings = Settings::default();
        settings.js8_sound_files.insert("cq".into(), share.clone());
        let (clip, why) = clip_for(&settings, Js8SoundEvent::Cq, Some(&share), &BTreeSet::new());
        assert_eq!(why, Some(SoundRefusal::Network));
        assert_eq!(clip.rate, tempo_audio_rate(), "the tone instead");
        let picked: BTreeSet<String> = ["//server/share/cq.wav".to_string()].into();
        let (_, why) = clip_for(
            &Settings::default(),
            Js8SoundEvent::Cq,
            Some("//server/share/cq.wav"),
            &picked,
        );
        assert_eq!(why, Some(SoundRefusal::Network), "picked this run");
    }

    /// The window reads each refusal by name (`ui/src/features/js8Sounds.ts`).
    #[test]
    fn a_refusal_reaches_the_window_by_name() {
        let names: Vec<String> = [
            SoundRefusal::Missing,
            SoundRefusal::NotAFile,
            SoundRefusal::Unreadable,
            SoundRefusal::TooLarge,
            SoundRefusal::NotWav,
            SoundRefusal::BadFormat,
            SoundRefusal::Network,
            SoundRefusal::NotPicked,
            SoundRefusal::TxDevice,
            SoundRefusal::TxDefault,
            SoundRefusal::TxUnsure,
            SoundRefusal::NoDevice,
            SoundRefusal::Failed,
            SoundRefusal::NoVoice,
        ]
        .iter()
        .map(|r| serde_json::to_string(r).unwrap())
        .collect();
        assert_eq!(
            names,
            [
                "\"missing\"",
                "\"notAFile\"",
                "\"unreadable\"",
                "\"tooLarge\"",
                "\"notWav\"",
                "\"badFormat\"",
                "\"network\"",
                "\"notPicked\"",
                "\"txDevice\"",
                "\"txDefault\"",
                "\"txUnsure\"",
                "\"noDevice\"",
                "\"failed\"",
                "\"noVoice\""
            ]
        );
        let ev: Js8SoundEvent = serde_json::from_str("\"callNew\"").unwrap();
        assert_eq!(ev, Js8SoundEvent::CallNew);
        assert!(serde_json::from_str::<Js8SoundEvent>("\"../etc\"").is_err());
    }

    /// VOX SAFETY, end to end on this side: the route a play takes from Settings hands the guard
    /// every TX audio device, so the operator's output set to one of them (by any spelling, the
    /// station's or a radio profile's, chosen before or after the TX device) refuses the sound.
    /// The device names are ALSA cards, which are two different devices by the rule of every
    /// platform (on Linux two cards, elsewhere two names), so the test reads the same on each.
    #[cfg(feature = "radio")]
    #[test]
    fn a_sound_routed_to_a_tx_audio_device_is_refused() {
        use tempo_audio::notify_sound::{refuse_tx, PlayRefusal};
        let mut settings = Settings {
            audio_out: "plughw:CARD=CODEC,DEV=0".into(),
            js8_sound_device: "hw:CARD=PCH,DEV=0".into(),
            ..Default::default()
        };
        let verdict = |s: &Settings| {
            let (device, tx) = sound_route(s, None, None);
            refuse_tx(&device, &device, &tx, None)
        };
        assert_eq!(verdict(&settings), Ok(()), "control: another output plays");
        settings.js8_sound_device = "PLUGHW:CARD=codec,DEV=0".into();
        assert_eq!(
            verdict(&settings),
            Err(PlayRefusal::TxDevice),
            "the station's TX device"
        );
        // A card of its own: `CODEC_1` would be a renumbered twin of the station's `CODEC`, the
        // same device, and refused with no radio at all.
        settings.js8_sound_device = "plughw:CARD=Device,DEV=0".into();
        settings.radios.push(tempo_app::settings::RadioProfile {
            audio_out: "plughw:CARD=Device,DEV=0".into(),
            ..Default::default()
        });
        assert_eq!(
            verdict(&settings),
            Err(PlayRefusal::TxDevice),
            "a radio profile's TX device"
        );
        settings.radios.clear();
        assert_eq!(verdict(&settings), Ok(()), "control: that radio removed");
        settings.audio_out = "plughw:CARD=Device,DEV=0".into();
        assert_eq!(
            verdict(&settings),
            Err(PlayRefusal::TxDevice),
            "the TX device changed to it after the output was picked"
        );
    }

    /// Settings' Test plays on the output the FORM holds (unsaved), and refuses it against the TX
    /// audio devices as saved AND as the form holds them: an edit to either side is checked
    /// before Save, and neither can let a sound through that the other refuses.
    /// ALSA card names, for the reason the test above gives.
    #[cfg(feature = "radio")]
    #[test]
    fn test_plays_on_the_forms_output_against_both_tx_lists() {
        use tempo_audio::notify_sound::{refuse_tx, PlayRefusal};
        let saved = Settings {
            audio_out: "plughw:CARD=CODEC,DEV=0".into(),
            js8_sound_device: "hw:CARD=PCH,DEV=0".into(),
            ..Default::default()
        };
        let verdict = |device: Option<&str>, form_tx: Option<Vec<String>>| {
            let (device, tx) = sound_route(&saved, device.map(String::from), form_tx);
            (device.clone(), refuse_tx(&device, &device, &tx, None))
        };
        assert_eq!(
            verdict(
                Some("hw:CARD=Headset,DEV=0"),
                Some(vec!["plughw:CARD=CODEC_2,DEV=0".into()])
            ),
            ("hw:CARD=Headset,DEV=0".to_string(), Ok(())),
            "the form's output, not the saved one"
        );
        assert_eq!(
            verdict(None, None),
            ("hw:CARD=PCH,DEV=0".to_string(), Ok(())),
            "no form: the saved output"
        );
        assert_eq!(
            verdict(
                Some("PLUGHW:CARD=codec,DEV=0"),
                Some(vec!["plughw:CARD=CODEC_2,DEV=0".into()])
            )
            .1,
            Err(PlayRefusal::TxDevice),
            "the saved TX device, though the form moved TX elsewhere"
        );
        assert_eq!(
            verdict(
                Some("hw:CARD=Headset,DEV=0"),
                Some(vec!["hw:CARD=Headset,DEV=0".into()])
            )
            .1,
            Err(PlayRefusal::TxDevice),
            "the form's TX device, before Save"
        );
    }

    /// Every sound command is registered, once each, and the old byte-handing command is gone: a
    /// command missing from the handler list fails in the window as "command not found" (and the
    /// window's beeps would hold for good, an unanswered output check holding them).
    #[test]
    fn every_sound_command_is_registered() {
        let src = include_str!("lib.rs");
        let handlers = src
            .split_once("tauri::generate_handler![")
            .and_then(|(_, rest)| rest.split_once("])"))
            .map(|(list, _)| list)
            .expect("lib.rs has a generate_handler! list");
        for named in [
            "js8_sounds::pick_js8_sound_file,",
            "js8_sounds::play_js8_sound,",
            "js8_sounds::ui_sounds_refused,",
            "js8_sounds::alert_sound_samples,",
            "speech::alert_speech_samples,",
        ] {
            assert_eq!(handlers.matches(named).count(), 1, "{named}");
        }
        assert!(!src.contains("read_js8_sound_file"));
    }
}
